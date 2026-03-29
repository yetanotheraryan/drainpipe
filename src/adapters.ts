import type { AdapterContext, PoolAdapter } from './types.js'

function wrapMethod<T extends Record<string, unknown>, K extends keyof T & string>(
  target: T,
  key: K,
  wrapper: (original: Function) => Function
): void {
  const original = target[key]
  if (typeof original !== 'function') {
    throw new Error(`Expected ${key} to be a function`)
  }

  target[key] = wrapper(original as Function) as T[K]
}

function patchClientRelease(client: unknown, context: AdapterContext): void {
  if (!client || typeof client !== 'object') {
    return
  }

  const maybeRelease = (client as Record<string, unknown>).release
  if (typeof maybeRelease !== 'function') {
    return
  }

  if ((client as Record<string, unknown>).__poolscopeReleasePatched) {
    return
  }

  Object.defineProperty(client, '__poolscopeReleasePatched', {
    value: true,
    configurable: true,
    enumerable: false
  })

  ;(client as Record<string, unknown>).release = function patchedRelease(this: unknown, ...args: unknown[]) {
    context.onRelease(client)
    return maybeRelease.apply(this, args)
  }
}

function resolveSequelizePool(target: Record<string, unknown>): Record<string, unknown> | null {
  const direct = target.pool
  if (direct && typeof direct === 'object') {
    return direct as Record<string, unknown>
  }

  const manager = target.connectionManager
  if (!manager || typeof manager !== 'object') {
    return null
  }

  const pool = (manager as Record<string, unknown>).pool
  return pool && typeof pool === 'object' ? (pool as Record<string, unknown>) : null
}

const sequelizeAdapter: PoolAdapter = {
  name: 'sequelize',
  supports(target) {
    if (!target || typeof target !== 'object') {
      return false
    }

    const pool = resolveSequelizePool(target as Record<string, unknown>)
    return !!pool && typeof pool.acquire === 'function' && typeof pool.release === 'function'
  },
  attach(target, context) {
    const pool = resolveSequelizePool(target)
    if (!pool) {
      throw new Error('Unable to locate Sequelize pool')
    }

    wrapMethod(pool, 'acquire', (original) => async function patchedAcquire(this: unknown, ...args: unknown[]) {
      const token = context.onAcquireStart()
      try {
        const connection = await original.apply(this, args)
        context.onAcquireSuccess(token, connection)
        return connection
      } catch (error) {
        context.onAcquireFailure(token, error)
        throw error
      }
    })

    wrapMethod(pool, 'release', (original) => function patchedRelease(this: unknown, connection: unknown, ...args: unknown[]) {
      context.onRelease(connection)
      return original.call(this, connection, ...args)
    })
  }
}

const pgAdapter: PoolAdapter = {
  name: 'pg',
  supports(target) {
    if (!target || typeof target !== 'object') {
      return false
    }

    const candidate = target as Record<string, unknown>
    return typeof candidate.connect === 'function' && ('options' in candidate || 'totalCount' in candidate)
  },
  attach(target, context) {
    wrapMethod(target, 'connect', (original) => async function patchedConnect(this: unknown, ...args: unknown[]) {
      const token = context.onAcquireStart()
      try {
        const client = await original.apply(this, args)
        context.onAcquireSuccess(token, client)
        patchClientRelease(client, context)
        return client
      } catch (error) {
        context.onAcquireFailure(token, error)
        throw error
      }
    })
  }
}

const mysql2Adapter: PoolAdapter = {
  name: 'mysql2',
  supports(target) {
    if (!target || typeof target !== 'object') {
      return false
    }

    const candidate = target as Record<string, unknown>
    return typeof candidate.getConnection === 'function'
  },
  attach(target, context) {
    wrapMethod(target, 'getConnection', (original) => async function patchedGetConnection(this: unknown, ...args: unknown[]) {
      const token = context.onAcquireStart()
      try {
        const connection = await original.apply(this, args)
        context.onAcquireSuccess(token, connection)
        patchClientRelease(connection, context)
        return connection
      } catch (error) {
        context.onAcquireFailure(token, error)
        throw error
      }
    })
  }
}

export const adapters: readonly PoolAdapter[] = [sequelizeAdapter, pgAdapter, mysql2Adapter]
