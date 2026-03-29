import type { LoggerLike } from './types.js';
export declare function createLogger(base: LoggerLike | undefined, prefix: string): LoggerLike;
export declare function prefixMessage(prefix: string, message: string): string;
