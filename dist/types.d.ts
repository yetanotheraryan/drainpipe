export interface LoggerLike {
    info?: (message: string, meta?: Record<string, unknown>) => void;
    warn: (message: string, meta?: Record<string, unknown>) => void;
    error: (message: string, meta?: Record<string, unknown>) => void;
}
export interface MonitorOptions {
    utilizationThreshold?: number;
    slowAcquireThreshold?: number;
    logger?: LoggerLike;
    logPrefix?: string;
    pollInterval?: number;
    longHoldThreshold?: number;
    maxEventBuffer?: number;
}
export interface PoolStats {
    active: number;
    idle: number | null;
    max: number | null;
    queued: number;
    utilization: number | null;
    avgWaitMs: number;
}
export interface MonitorHandle {
    stop: () => void;
    stats: () => PoolStats;
}
export interface AdapterContext {
    readonly name: string;
    getCapacity: () => {
        active: number;
        idle: number | null;
        max: number | null;
        queued: number;
    };
    onAcquireStart: () => symbol;
    onAcquireSuccess: (token: symbol, connection: unknown) => void;
    onAcquireFailure: (token: symbol, error: unknown) => void;
    onRelease: (connection: unknown) => void;
}
export interface PoolAdapter {
    readonly name: string;
    supports: (target: unknown) => boolean;
    attach: (target: Record<string, unknown>, context: AdapterContext) => void;
}
