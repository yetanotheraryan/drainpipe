import { adapters } from './adapters.js';
import { createLogger, prefixMessage } from './logger.js';
import { RingBuffer } from './ring-buffer.js';
const DEFAULTS = {
    utilizationThreshold: 0.8,
    slowAcquireThreshold: 500,
    pollInterval: 5_000,
    logPrefix: '[poolscope]',
    longHoldThreshold: 30_000,
    maxEventBuffer: 50
};
function now() {
    return Date.now();
}
function inferMax(target) {
    const options = target.options;
    if (options && typeof options === 'object' && typeof options.max === 'number') {
        return options.max;
    }
    const config = target.config;
    if (config && typeof config === 'object' && typeof config.connectionLimit === 'number') {
        return config.connectionLimit;
    }
    return null;
}
function resolveStatsTarget(target) {
    const connectionManager = target.connectionManager;
    if (connectionManager && typeof connectionManager === 'object') {
        const pool = connectionManager.pool;
        if (pool && typeof pool === 'object') {
            return pool;
        }
    }
    return target;
}
function readCapacity(target) {
    const activeCandidates = [
        target.borrowed,
        target.borrowedCount,
        target.totalCount,
        target.acquiredConnections,
        target._allConnections
    ];
    let active = 0;
    for (const candidate of activeCandidates) {
        if (typeof candidate === 'number') {
            active = candidate;
            break;
        }
        if (Array.isArray(candidate)) {
            active = candidate.length;
            break;
        }
    }
    const idleCandidates = [target.available, target.availableObjectsCount, target.idleCount, target._freeConnections];
    let idle = null;
    for (const candidate of idleCandidates) {
        if (typeof candidate === 'number') {
            idle = candidate;
            break;
        }
        if (Array.isArray(candidate)) {
            idle = candidate.length;
            break;
        }
    }
    const queuedCandidates = [target.pending, target.waitingCount, target.pendingAcquires, target._connectionQueue];
    let queued = 0;
    for (const candidate of queuedCandidates) {
        if (typeof candidate === 'number') {
            queued = candidate;
            break;
        }
        if (Array.isArray(candidate)) {
            queued = candidate.length;
            break;
        }
    }
    const maxCandidates = [target.max, target.size, target._count];
    let max = null;
    for (const candidate of maxCandidates) {
        if (typeof candidate === 'number') {
            max = candidate;
            break;
        }
    }
    if (max === null) {
        max = inferMax(target);
    }
    return { active, idle, max, queued };
}
function isTimeoutError(error) {
    if (!error || typeof error !== 'object') {
        return false;
    }
    const candidate = error;
    const code = typeof candidate.code === 'string' ? candidate.code.toLowerCase() : '';
    const name = typeof candidate.name === 'string' ? candidate.name.toLowerCase() : '';
    const message = typeof candidate.message === 'string' ? candidate.message.toLowerCase() : '';
    return code.includes('timeout') || name.includes('timeout') || message.includes('timed out');
}
export function monitor(poolish, options = {}) {
    if (!poolish || typeof poolish !== 'object') {
        throw new TypeError('poolscope.monitor expects a pool, Sequelize instance, or pool-like object');
    }
    const target = poolish;
    const statsTarget = resolveStatsTarget(target);
    const logger = createLogger(options.logger, options.logPrefix ?? DEFAULTS.logPrefix);
    const config = {
        utilizationThreshold: options.utilizationThreshold ?? DEFAULTS.utilizationThreshold,
        slowAcquireThreshold: options.slowAcquireThreshold ?? DEFAULTS.slowAcquireThreshold,
        pollInterval: options.pollInterval ?? DEFAULTS.pollInterval,
        logPrefix: options.logPrefix ?? DEFAULTS.logPrefix,
        longHoldThreshold: options.longHoldThreshold ?? DEFAULTS.longHoldThreshold,
        maxEventBuffer: options.maxEventBuffer ?? DEFAULTS.maxEventBuffer
    };
    const adapter = adapters.find((candidate) => candidate.supports(target));
    if (!adapter) {
        throw new Error('poolscope could not detect a supported pool implementation');
    }
    const waitBuffer = new RingBuffer(config.maxEventBuffer);
    const activeTokens = new Map();
    const holds = new WeakMap();
    let pending = 0;
    let pressureOpen = false;
    let exhaustionOpen = false;
    const context = {
        name: adapter.name,
        getCapacity: () => readCapacity(statsTarget),
        onAcquireStart: () => {
            const token = Symbol('acquire');
            activeTokens.set(token, now());
            pending += 1;
            return token;
        },
        onAcquireSuccess: (token, connection) => {
            const startedAt = activeTokens.get(token);
            activeTokens.delete(token);
            pending = Math.max(0, pending - 1);
            if (typeof startedAt === 'number') {
                const waitMs = now() - startedAt;
                waitBuffer.push(waitMs);
                if (waitMs >= config.slowAcquireThreshold) {
                    logger.warn(prefixMessage(config.logPrefix, `Slow acquire: waited ${formatMs(waitMs)} for a connection`), {
                        adapter: adapter.name,
                        waitMs,
                        thresholdMs: config.slowAcquireThreshold
                    });
                }
            }
            if (connection && typeof connection === 'object') {
                holds.set(connection, now());
            }
        },
        onAcquireFailure: (token, error) => {
            const startedAt = activeTokens.get(token);
            activeTokens.delete(token);
            pending = Math.max(0, pending - 1);
            if (typeof startedAt === 'number') {
                waitBuffer.push(now() - startedAt);
            }
            if (isTimeoutError(error)) {
                const snapshot = context.getCapacity();
                logger.error(prefixMessage(config.logPrefix, 'Connection timeout: acquire request timed out'), {
                    adapter: adapter.name,
                    active: snapshot.active,
                    max: snapshot.max,
                    queued: snapshot.queued + pending
                });
            }
        },
        onRelease: (connection) => {
            if (connection && typeof connection === 'object') {
                const acquiredAt = holds.get(connection);
                if (typeof acquiredAt === 'number') {
                    const heldMs = now() - acquiredAt;
                    if (heldMs >= config.longHoldThreshold) {
                        logger.warn(prefixMessage(config.logPrefix, `Long-held connection: ${formatMs(heldMs)} before release`), {
                            adapter: adapter.name,
                            heldMs,
                            thresholdMs: config.longHoldThreshold
                        });
                    }
                    holds.delete(connection);
                }
            }
        }
    };
    adapter.attach(target, context);
    const timer = setInterval(() => {
        const snapshot = context.getCapacity();
        const stats = toStats(snapshot, pending, waitBuffer.values());
        if (stats.max !== null && stats.utilization !== null && stats.utilization >= config.utilizationThreshold) {
            if (!pressureOpen) {
                pressureOpen = true;
                logger.warn(prefixMessage(config.logPrefix, `Pool pressure: ${stats.active}/${stats.max} connections active (${Math.round(stats.utilization * 100)}% utilized)`), {
                    adapter: adapter.name,
                    active: stats.active,
                    max: stats.max,
                    queued: stats.queued,
                    avgWaitMs: stats.avgWaitMs,
                    utilization: stats.utilization
                });
            }
        }
        else if (pressureOpen) {
            pressureOpen = false;
            if (typeof logger.info === 'function') {
                logger.info(prefixMessage(config.logPrefix, 'Pool recovery: utilization dropped below threshold'), {
                    adapter: adapter.name,
                    ...stats
                });
            }
        }
        const exhausted = stats.max !== null && stats.active >= stats.max && stats.queued > 0;
        if (exhausted && !exhaustionOpen) {
            exhaustionOpen = true;
            logger.error(prefixMessage(config.logPrefix, `Pool exhaustion: ${stats.active}/${stats.max} active, ${stats.queued} requests queued`), {
                adapter: adapter.name,
                active: stats.active,
                max: stats.max,
                queued: stats.queued,
                avgWaitMs: stats.avgWaitMs
            });
        }
        else if (!exhausted) {
            exhaustionOpen = false;
        }
    }, config.pollInterval);
    const maybeTimer = timer;
    if (typeof maybeTimer.unref === 'function') {
        maybeTimer.unref();
    }
    return {
        stop() {
            clearInterval(timer);
        },
        stats() {
            return toStats(context.getCapacity(), pending, waitBuffer.values());
        }
    };
}
function toStats(snapshot, pending, waits) {
    const queued = snapshot.queued + pending;
    const utilization = snapshot.max && snapshot.max > 0 ? snapshot.active / snapshot.max : null;
    const avgWaitMs = waits.length === 0 ? 0 : waits.reduce((sum, value) => sum + value, 0) / waits.length;
    return {
        active: snapshot.active,
        idle: snapshot.idle,
        max: snapshot.max,
        queued,
        utilization,
        avgWaitMs
    };
}
function formatMs(value) {
    if (value >= 1000) {
        return `${(value / 1000).toFixed(2)}s`;
    }
    return `${Math.round(value)}ms`;
}
