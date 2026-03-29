import type { LoggerLike } from './types.js'

export function createLogger(base: LoggerLike | undefined, prefix: string): LoggerLike {
  if (base) {
    return base
  }

  return {
    info: (message, meta) => console.info(prefixMessage(prefix, message), meta ?? {}),
    warn: (message, meta) => console.warn(prefixMessage(prefix, message), meta ?? {}),
    error: (message, meta) => console.error(prefixMessage(prefix, message), meta ?? {})
  }
}

export function prefixMessage(prefix: string, message: string): string {
  return `${prefix} ${message}`
}
