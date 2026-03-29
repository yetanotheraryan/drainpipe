function wrapMethod(target, key, wrapper) {
    const original = target[key];
    if (typeof original !== 'function') {
        throw new Error(`Expected ${key} to be a function`);
    }
    target[key] = wrapper(original);
}
function patchClientRelease(client, context) {
    if (!client || typeof client !== 'object') {
        return;
    }
    const maybeRelease = client.release;
    if (typeof maybeRelease !== 'function') {
        return;
    }
    if (client.__poolscopeReleasePatched) {
        return;
    }
    Object.defineProperty(client, '__poolscopeReleasePatched', {
        value: true,
        configurable: true,
        enumerable: false
    });
    client.release = function patchedRelease(...args) {
        context.onRelease(client);
        return maybeRelease.apply(this, args);
    };
}
function resolveSequelizePool(target) {
    const direct = target.pool;
    if (direct && typeof direct === 'object') {
        return direct;
    }
    const manager = target.connectionManager;
    if (!manager || typeof manager !== 'object') {
        return null;
    }
    const pool = manager.pool;
    return pool && typeof pool === 'object' ? pool : null;
}
const sequelizeAdapter = {
    name: 'sequelize',
    supports(target) {
        if (!target || typeof target !== 'object') {
            return false;
        }
        const pool = resolveSequelizePool(target);
        return !!pool && typeof pool.acquire === 'function' && typeof pool.release === 'function';
    },
    attach(target, context) {
        const pool = resolveSequelizePool(target);
        if (!pool) {
            throw new Error('Unable to locate Sequelize pool');
        }
        wrapMethod(pool, 'acquire', (original) => async function patchedAcquire(...args) {
            const token = context.onAcquireStart();
            try {
                const connection = await original.apply(this, args);
                context.onAcquireSuccess(token, connection);
                return connection;
            }
            catch (error) {
                context.onAcquireFailure(token, error);
                throw error;
            }
        });
        wrapMethod(pool, 'release', (original) => function patchedRelease(connection, ...args) {
            context.onRelease(connection);
            return original.call(this, connection, ...args);
        });
    }
};
const pgAdapter = {
    name: 'pg',
    supports(target) {
        if (!target || typeof target !== 'object') {
            return false;
        }
        const candidate = target;
        return typeof candidate.connect === 'function' && ('options' in candidate || 'totalCount' in candidate);
    },
    attach(target, context) {
        wrapMethod(target, 'connect', (original) => async function patchedConnect(...args) {
            const token = context.onAcquireStart();
            try {
                const client = await original.apply(this, args);
                context.onAcquireSuccess(token, client);
                patchClientRelease(client, context);
                return client;
            }
            catch (error) {
                context.onAcquireFailure(token, error);
                throw error;
            }
        });
    }
};
const mysql2Adapter = {
    name: 'mysql2',
    supports(target) {
        if (!target || typeof target !== 'object') {
            return false;
        }
        const candidate = target;
        return typeof candidate.getConnection === 'function';
    },
    attach(target, context) {
        wrapMethod(target, 'getConnection', (original) => async function patchedGetConnection(...args) {
            const token = context.onAcquireStart();
            try {
                const connection = await original.apply(this, args);
                context.onAcquireSuccess(token, connection);
                patchClientRelease(connection, context);
                return connection;
            }
            catch (error) {
                context.onAcquireFailure(token, error);
                throw error;
            }
        });
    }
};
export const adapters = [sequelizeAdapter, pgAdapter, mysql2Adapter];
