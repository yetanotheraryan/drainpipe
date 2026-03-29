# poolscope

> Real-time connection pool observability for Node.js — drop it in, forget about silent exhaustion.

[![npm version](https://img.shields.io/npm/v/poolscope?style=flat-square&color=crimson)](https://www.npmjs.com/package/poolscope)
[![license](https://img.shields.io/npm/l/poolscope?style=flat-square&color=gray)](./LICENSE)
[![zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen?style=flat-square)](./package.json)
[![node](https://img.shields.io/node/v/poolscope?style=flat-square)](./package.json)

---

Connection pool exhaustion is one of the hardest production bugs to debug. By the time your app starts throwing `TimeoutError: ResourceRequest timed out`, your users are already seeing errors — and your logs give you nothing useful.

**poolscope** wraps your existing DB client's connection pool and logs structured, actionable warnings the moment something starts going wrong. No dashboards, no sidecars, no infra changes. Just `npm install` and two lines of code.

---

## The problem

```
TimeoutError: ResourceRequest timed out
    at ResourceRequest.timeout (/node_modules/generic-pool/lib/ResourceRequest.js:62)
```

You've seen this. You don't know why it happened. Was the pool too small? Were connections leaking? Was there a query holding a connection for 30 seconds? You have no idea — because nothing was watching.

---

## The fix

```js
import { monitor } from 'poolscope'

monitor(sequelizeInstance)
```

Now your logs look like this when things start degrading:

```
[poolscope] ⚠  Pool pressure: 18/20 connections active (90% utilized)
[poolscope] ⚠  Slow acquire: waited 1.84s for a connection (threshold: 500ms)
[poolscope] 🔴 Pool exhaustion: 20/20 active, 4 requests queued, avg wait 3.1s
[poolscope] 🔴 Connection timeout: pool saturated for 6s — consider increasing pool.max
```

You see the problem forming before it cascades.

---

## Install

```bash
npm install poolscope
```

---

## Usage

### Sequelize

```js
import { Sequelize } from 'sequelize'
import { monitor } from 'poolscope'

const sequelize = new Sequelize(process.env.DATABASE_URL, {
  pool: { max: 20, min: 2, acquire: 30000, idle: 10000 }
})

monitor(sequelize)
```

### node-postgres (pg)

```js
import { Pool } from 'pg'
import { monitor } from 'poolscope'

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 20 })

monitor(pool)
```

### mysql2

```js
import mysql from 'mysql2/promise'
import { monitor } from 'poolscope'

const pool = mysql.createPool({ uri: process.env.DATABASE_URL, connectionLimit: 20 })

monitor(pool)
```

---

## Configuration

All options are optional. Defaults are production-safe.

```js
monitor(sequelize, {
  // Log level threshold for pool utilization warnings
  // Default: 0.8 (warn when 80%+ of connections are active)
  utilizationThreshold: 0.8,

  // Warn when acquiring a connection takes longer than this (ms)
  // Default: 500
  slowAcquireThreshold: 500,

  // Custom logger — defaults to console. Pass your winston/pino instance.
  // Must implement .warn() and .error()
  logger: pinoInstance,

  // Prefix for all log messages
  // Default: '[poolscope]'
  logPrefix: '[poolscope]',

  // Polling interval for utilization checks (ms)
  // Default: 5000
  pollInterval: 5000,
})
```

---

## What it monitors

| Event | Severity | Description |
|---|---|---|
| Pool utilization > threshold | `warn` | X/max connections active, approaching exhaustion |
| Slow connection acquire | `warn` | Waited longer than `slowAcquireThreshold` ms |
| Pool fully exhausted | `error` | All connections active, requests queuing |
| Connection timeout | `error` | Acquire timed out, request rejected |
| Long-held connection | `warn` | A connection held longer than expected (possible leak) |
| Pool recovery | `info` | Utilization dropped back below threshold |

---

## Bring your own logger

poolscope works with any logger that implements `.warn()` and `.error()`.

```js
import pino from 'pino'
import { monitor } from 'poolscope'

const logger = pino({ level: 'warn' })

monitor(sequelize, { logger })
```

Structured log output when using pino:

```json
{
  "level": "warn",
  "time": 1700000000000,
  "msg": "Pool pressure detected",
  "active": 18,
  "max": 20,
  "utilization": 0.9,
  "queued": 2,
  "avgWaitMs": 340
}
```

---

## How it works

poolscope wraps the internal acquire/release hooks of your DB client's connection pool — no monkey-patching globals, no forking the client, no modifying query behavior. It instruments only the lifecycle events of the pool itself:

- `acquire` — a connection was requested
- `release` — a connection was returned
- `timeout` — an acquire request timed out
- `destroy` — a connection was destroyed (evicted from pool)

It maintains an in-memory ring buffer of recent events and computes rolling stats (utilization, avg wait time, queue depth) on each polling tick. When any stat crosses a configured threshold, it logs once — not on every event — to keep your logs clean.

Zero runtime dependencies. The ring buffer, stats aggregation, and log formatting are all implemented from scratch (~300 lines).

---

## Zero dependencies

poolscope has **no runtime dependencies**. The entire library is vanilla TypeScript compiled to a single JS file. You're not pulling in a logging framework, a metrics agent, or an HTTP server.

Your `node_modules` stays clean. Your bundle stays lean. Your security surface stays small.

---

## Why not just use Prometheus / Datadog?

You should — in production, at scale. poolscope is not a replacement for your metrics pipeline.

It's for the gap between "my app just fell over" and "I have a full observability stack set up." It's for staging environments, for early-stage services, for the 3am incident where you need to know right now why your DB connections are exhausted.

It's also for **development** — catching pool issues before they ever reach production.

---

## Roadmap

- [x] Sequelize support
- [x] node-postgres (pg) support
- [x] mysql2 support
- [ ] CLI mode — `npx poolscope` for live terminal monitoring without code changes
- [ ] Prometheus metrics endpoint
- [ ] knex support
- [ ] Drizzle ORM support

---

## Contributing

PRs are welcome. If you're adding support for a new DB client, look at `src/collectors/sequelize.ts` as a reference — each collector is ~50 lines and follows the same interface.

```bash
git clone https://github.com/yetanotheraryan/poolscope
cd poolscope
npm install
npm test
```

---

## License

MIT