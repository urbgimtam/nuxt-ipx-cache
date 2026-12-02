import type { OutgoingHttpHeaders } from 'node:http';
/**
 * @param cacheDir Persistance cache directory.
 * @param defaultTTL Default TTL in seconds
 */
export declare function createIPXCache(cacheDir: string, defaultTTL?: number): CacheStorage;
export interface CachedData {
    data: Buffer;
    meta: OutgoingHttpHeaders;
}
export type PayloadData = Omit<CachedData, 'data'> & {
    data: Buffer | Uint8Array | Blob;
};
export interface CacheStorage {
    set: (path: string, val: PayloadData) => Promise<void>;
    get: (path: string) => Promise<CachedData | undefined>;
    del: (path: string) => Promise<void>;
    clear: () => Promise<void>;
}
