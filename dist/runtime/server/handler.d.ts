import { type CacheStorage } from './cache.js';
export interface IPXCacheConfig {
    ipxPrefix: string;
    cacheDir: string;
    maxAge: number;
}
/**
 * Creates the H3 event handler middleware that intercepts IPX requests, short-circuits on cache hits,
 * and captures 200 GET responses on cache misses.
 */
export declare function createIPXCacheMiddleware(config: IPXCacheConfig, existingStore?: CacheStorage): import("h3").EventHandler<import("h3").EventHandlerRequest, Promise<void | Buffer<ArrayBufferLike> | "">>;
