import type { OutgoingHttpHeaders } from 'node:http';

import { defineEventHandler, getHeader, sendNoContent, setHeaders } from 'h3';

import { processPath } from '../utils/path';
import { createIPXCache, type CacheStorage } from './cache';

export interface IPXCacheConfig {
  ipxPrefix: string;
  cacheDir: string;
  maxAge: number;
}

function toBuffer(chunk: unknown, encoding?: unknown): Buffer | undefined {
  if (chunk == null || typeof chunk === 'function') return undefined;
  if (Buffer.isBuffer(chunk)) return Buffer.from(chunk);
  if (chunk instanceof Uint8Array) return Buffer.from(chunk);
  if (typeof chunk === 'string') {
    const enc = typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8';
    return Buffer.from(chunk, enc);
  }
  return undefined;
}

function stripWeakPrefix(etag: string): string {
  return etag.replace(/^W\//i, '').trim();
}

function matchesIfNoneMatch(
  ifNoneMatch: string | undefined,
  etag: string | number | string[] | undefined
): boolean {
  if (!ifNoneMatch || !etag) return false;
  const rawEtag = Array.isArray(etag) ? etag[0] : etag;
  if (!rawEtag) return false;
  const target = stripWeakPrefix(String(rawEtag));
  if (!target) return false;

  const trimmedHeader = ifNoneMatch.trim();
  if (trimmedHeader === '*') return true;

  const candidates = trimmedHeader.match(/(?:W\/)?"[^"]*"|\*/g) ?? trimmedHeader.split(',');
  return candidates.some((candidate) => {
    const token = candidate.trim();
    return token === '*' || stripWeakPrefix(token) === target;
  });
}

function buildDefinedHeaders(headers: OutgoingHttpHeaders): Record<string, string | string[]> {
  const result: Record<string, string | string[]> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    result[key] = Array.isArray(value) ? value.map(String) : String(value);
  }
  return result;
}

/**
 * Creates the H3 event handler middleware that intercepts IPX requests, short-circuits on cache hits,
 * and captures 200 GET responses on cache misses.
 */
export function createIPXCacheMiddleware(config: IPXCacheConfig, existingStore?: CacheStorage) {
  const maxAge = Number(config.maxAge);
  const ipxPrefix = `${config.ipxPrefix.replace(/\/+$/, '')}/`;
  const cacheStore = existingStore ?? createIPXCache(config.cacheDir, maxAge);
  const cacheControl = `public, max-age=${maxAge}, s-maxage=${maxAge}, no-transform`;

  return defineEventHandler(async (evt) => {
    if (!evt.path.startsWith(ipxPrefix) || (evt.method !== 'GET' && evt.method !== 'HEAD')) {
      return;
    }

    const reqUrl = processPath(ipxPrefix, evt.path);

    if (!getHeader(evt, 'cache-control')?.includes('ipx-purge')) {
      const cached = await cacheStore.get(reqUrl);
      if (cached) {
        if (matchesIfNoneMatch(getHeader(evt, 'if-none-match'), cached.meta.etag)) {
          setHeaders(
            evt,
            buildDefinedHeaders({
              etag: cached.meta.etag,
              expires: cached.meta.expires,
              'cache-control': cacheControl,
              'last-modified': cached.meta['last-modified'],
              'cache-status': 'HIT',
            })
          );
          return sendNoContent(evt, 304);
        }

        setHeaders(
          evt,
          buildDefinedHeaders({
            ...cached.meta,
            'cache-control': cacheControl,
            'content-length': cached.data.byteLength.toString(),
            'cache-status': 'HIT',
          })
        );

        if (evt.method === 'HEAD') return '';
        return cached.data;
      }
    }

    const originalRes = evt.node.res;
    const chunks: Buffer[] = [];
    const writeHeadHeaders: OutgoingHttpHeaders = {};
    let headersApplied = false;
    let ended = false;
    let missExpires = '';

    const applyMissHeaders = () => {
      if (headersApplied || originalRes.headersSent) return;
      headersApplied = true;
      if (originalRes.statusCode === 200 || originalRes.statusCode === 304) {
        missExpires = new Date(Date.now() + maxAge * 1000).toUTCString();
        setHeaders(evt, {
          expires: missExpires,
          'cache-control': cacheControl,
          'cache-status': 'MISS',
        });
      } else {
        setHeaders(evt, { 'cache-status': 'MISS' });
      }
    };

    const originalWriteHead = originalRes.writeHead;
    const originalWrite = originalRes.write;
    const originalEnd = originalRes.end;

    originalRes.writeHead = ((statusCode: number, ...rest: unknown[]) => {
      originalRes.statusCode = statusCode;
      const updatedRest = [...rest];
      const headersIdx = updatedRest.findIndex((arg) => arg !== null && typeof arg === 'object');
      const headersArg = headersIdx >= 0 ? updatedRest[headersIdx] : undefined;
      const shouldOverrideCacheHeaders = statusCode === 200 || statusCode === 304;

      if (Array.isArray(headersArg)) {
        const filteredHeaders: string[] = [];
        for (let i = 0; i < headersArg.length; i += 2) {
          const key = String(headersArg[i]);
          const val = headersArg[i + 1];
          const lowerKey = key.toLowerCase();
          writeHeadHeaders[lowerKey] = val === undefined ? undefined : String(val);
          if (
            shouldOverrideCacheHeaders &&
            (lowerKey === 'cache-control' || lowerKey === 'expires' || lowerKey === 'cache-status')
          ) {
            continue;
          }
          if (val !== undefined) {
            filteredHeaders.push(key, String(val));
          }
        }
        updatedRest[headersIdx] = filteredHeaders;
      } else if (headersArg && typeof headersArg === 'object') {
        const clonedHeaders: OutgoingHttpHeaders = {};
        for (const [key, val] of Object.entries(headersArg as OutgoingHttpHeaders)) {
          const lowerKey = key.toLowerCase();
          writeHeadHeaders[lowerKey] = val;
          if (
            shouldOverrideCacheHeaders &&
            (lowerKey === 'cache-control' || lowerKey === 'expires' || lowerKey === 'cache-status')
          ) {
            continue;
          }
          clonedHeaders[key] = val;
        }
        updatedRest[headersIdx] = clonedHeaders;
      }

      applyMissHeaders();
      return Reflect.apply(originalWriteHead, originalRes, [statusCode, ...updatedRest]);
    }) as typeof originalRes.writeHead;

    originalRes.write = ((...args: unknown[]) => {
      if (evt.method === 'GET') {
        const buf = toBuffer(args[0], args[1]);
        if (buf && buf.byteLength > 0) chunks.push(buf);
      }
      applyMissHeaders();
      return Reflect.apply(originalWrite, originalRes, args);
    }) as typeof originalRes.write;

    originalRes.end = ((...args: unknown[]) => {
      if (evt.method === 'GET') {
        const buf = toBuffer(args[0], args[1]);
        if (buf && buf.byteLength > 0) chunks.push(buf);
      }
      applyMissHeaders();
      const result = Reflect.apply(originalEnd, originalRes, args);

      if (!ended) {
        ended = true;
        if (originalRes.statusCode === 200 && evt.method === 'GET') {
          const data = Buffer.concat(chunks);
          if (data.byteLength > 0) {
            const originHead = originalRes.getHeaders();
            const meta: OutgoingHttpHeaders = {
              etag: originHead['etag'] ?? writeHeadHeaders['etag'],
              expires: missExpires || new Date(Date.now() + maxAge * 1000).toUTCString(),
              'content-type': originHead['content-type'] ?? writeHeadHeaders['content-type'],
              'cache-control': cacheControl,
              'last-modified': originHead['last-modified'] ?? writeHeadHeaders['last-modified'],
              'content-length': data.byteLength.toString(),
            };
            void cacheStore.set(reqUrl, { data, meta });
          }
        }
      }

      return result;
    }) as typeof originalRes.end;
  });
}
