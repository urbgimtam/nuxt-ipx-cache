import { basename, extname } from 'node:path';

import { hash } from 'ohash';

const MAX_SEGMENT_LENGTH = 100;
const MAX_DECODE_ITERATIONS = 3;

function safeHash(input: string): string {
  return hash(input).replace(/[^\w-]/g, '_');
}

function safeDecode(input: string): string {
  try {
    return decodeURIComponent(input);
  } catch {
    return input;
  }
}

function hasTraversalSegment(value: string): boolean {
  let current = value;
  for (let i = 0; i <= MAX_DECODE_ITERATIONS; i++) {
    if (current.includes('\0')) return true;
    const segments = current.split(/[/\\:]/);
    if (segments.some((seg) => seg === '.' || seg === '..')) return true;
    if (i === MAX_DECODE_ITERATIONS) break;
    const next = safeDecode(current);
    if (next === current) break;
    current = next;
  }
  return false;
}

function sanitizeSegment(segment: string): string {
  const cleaned = segment.replace(/[^\w.-]/g, '_').replace(/^\.+/, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return `_${safeHash(segment)}`;
  }
  if (cleaned.length > MAX_SEGMENT_LENGTH) {
    const suffix = `_${safeHash(segment)}`;
    const prefixLen = Math.max(1, MAX_SEGMENT_LENGTH - suffix.length);
    return `${cleaned.slice(0, prefixLen)}${suffix}`;
  }
  return cleaned;
}

/**
 * Converts an IPX request path into a safe, deterministic cache key scoped within `cacheDir`.
 */
export function processPath(prefix: string, original = ''): string {
  const normalizedPrefix = prefix.endsWith('/') ? prefix : `${prefix}/`;
  const withoutPrefix = original.startsWith(normalizedPrefix)
    ? original.slice(normalizedPrefix.length)
    : original.replace(/^\/+/, '');

  const [rawParams = '_', ...upstreamParts] = withoutPrefix.split('/');
  const rawUpstream = upstreamParts.join('/');

  if (hasTraversalSegment(rawParams) || hasTraversalSegment(rawUpstream)) {
    return `_hashed/${safeHash(withoutPrefix)}`;
  }

  const parsedParams = sanitizeSegment(safeDecode(rawParams).replaceAll('&', '-') || '_');

  let asUrl: URL;
  try {
    const decodedUpstream = safeDecode(rawUpstream);
    asUrl = new URL(decodedUpstream, 'http://localhost');
  } catch {
    return `_hashed/${safeHash(withoutPrefix)}`;
  }

  const rawPathSegments = asUrl.pathname.replaceAll('\\', '/').split('/').filter(Boolean);
  const fullFileName = rawPathSegments.pop() || 'index';
  const pathSegments = rawPathSegments.map((seg) => sanitizeSegment(seg));

  const rawExt = extname(fullFileName);
  const safeExt = rawExt.length > 1 ? `.${sanitizeSegment(rawExt.slice(1))}` : '';
  const rawBase = basename(fullFileName, rawExt);

  let fileName = sanitizeSegment(rawBase || fullFileName);
  if (asUrl.search) {
    fileName = `${fileName}_${safeHash(asUrl.search)}`;
  }
  if (fileName.length + safeExt.length > MAX_SEGMENT_LENGTH) {
    const suffix = `_${safeHash(fullFileName + asUrl.search)}`;
    const prefixLen = Math.max(1, MAX_SEGMENT_LENGTH - safeExt.length - suffix.length);
    fileName = `${fileName.slice(0, prefixLen)}${suffix}`;
  }

  const hostSegment = sanitizeSegment(
    asUrl.port ? `${asUrl.hostname}_${asUrl.port}` : asUrl.hostname || 'localhost'
  );

  return [hostSegment, ...pathSegments, parsedParams, `${fileName}${safeExt}`].join('/');
}
