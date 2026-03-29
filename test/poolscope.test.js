import test from 'node:test'
import assert from 'node:assert/strict'

const { monitor } = await import('../dist/index.js')

function createLogger() {
  const entries = []
  return {
    entries,
    logger: {
      info(message, meta) {
        entries.push({ level: 'info', message, meta })
      },
      warn(message, meta) {
        entries.push({ level: 'warn', message, meta })
      },
      error(message, meta) {
        entries.push({ level: 'error', message, meta })
      }
    }
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

test('logs slow acquires and long-held releases for a pg-like pool', async () => {
  const { entries, logger } = createLogger()
  let active = 0
  const pool = {
    totalCount: 0,
    idleCount: 0,
    waitingCount: 0,
    options: { max: 2 },
    async connect() {
      this.waitingCount += 1
      await delay(25)
      this.waitingCount -= 1
      this.totalCount = ++active
      this.idleCount = 0
      return {
        release: () => {
          active -= 1
          pool.totalCount = active
          pool.idleCount = 1
        }
      }
    }
  }

  const handle = monitor(pool, {
    logger,
    logPrefix: '[poolscope]',
    slowAcquireThreshold: 10,
    longHoldThreshold: 10,
    pollInterval: 100
  })

  const client = await pool.connect()
  await delay(20)
  client.release()
  handle.stop()

  assert.equal(entries.some((entry) => entry.level === 'warn' && entry.message.includes('Slow acquire')), true)
  assert.equal(entries.some((entry) => entry.level === 'warn' && entry.message.includes('Long-held connection')), true)
})

test('logs pressure, exhaustion, and recovery for a sequelize-like pool', async () => {
  const { entries, logger } = createLogger()
  const state = {
    borrowed: 0,
    available: 0,
    pending: 0,
    max: 2
  }

  const sequelize = {
    connectionManager: {
      pool: {
        get borrowed() {
          return state.borrowed
        },
        get available() {
          return state.available
        },
        get pending() {
          return state.pending
        },
        get max() {
          return state.max
        },
        async acquire() {
          state.pending += 1
          await delay(5)
          state.pending -= 1
          state.borrowed += 1
          return { id: state.borrowed }
        },
        release() {
          state.borrowed -= 1
          state.available += 1
        }
      }
    }
  }

  const handle = monitor(sequelize, {
    logger,
    utilizationThreshold: 0.5,
    pollInterval: 20
  })

  const a = await sequelize.connectionManager.pool.acquire()
  const b = await sequelize.connectionManager.pool.acquire()
  state.pending = 2

  await delay(35)
  sequelize.connectionManager.pool.release(a)
  sequelize.connectionManager.pool.release(b)
  state.pending = 0
  state.available = 2

  await delay(35)
  handle.stop()

  assert.equal(entries.some((entry) => entry.level === 'warn' && entry.message.includes('Pool pressure')), true)
  assert.equal(entries.some((entry) => entry.level === 'error' && entry.message.includes('Pool exhaustion')), true)
  assert.equal(entries.some((entry) => entry.level === 'info' && entry.message.includes('Pool recovery')), true)
})

test('logs timeouts for failed acquires', async () => {
  const { entries, logger } = createLogger()
  const pool = {
    totalCount: 1,
    waitingCount: 0,
    options: { max: 1 },
    async connect() {
      this.waitingCount += 1
      await delay(5)
      this.waitingCount -= 1
      const error = new Error('ResourceRequest timed out')
      error.name = 'TimeoutError'
      throw error
    }
  }

  const handle = monitor(pool, { logger, pollInterval: 50 })
  await assert.rejects(() => pool.connect(), /timed out/)
  handle.stop()

  assert.equal(entries.some((entry) => entry.level === 'error' && entry.message.includes('Connection timeout')), true)
})

test('throws for unsupported pools', () => {
  assert.throws(() => monitor({ foo: 'bar' }), /could not detect/)
})
