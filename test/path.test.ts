import { resolve, sep } from 'node:path';
import { describe, it, expect } from 'vitest';

import { processPath } from '../src/runtime/utils/path';

const CACHE_DIR = resolve('/tmp/test-ipx-cache');
const CACHE_PREFIX = CACHE_DIR.endsWith(sep) ? CACHE_DIR : `${CACHE_DIR}${sep}`;

function assertContained(key: string) {
  expect(key).not.toContain('..');
  expect(key).not.toContain('\\');
  expect(key).not.toContain(':');
  expect(key).not.toContain('\0');
  const fullPath = resolve(CACHE_DIR, key);
  expect(fullPath.startsWith(CACHE_PREFIX)).toBe(true);
}

describe('processPath', () => {
  it('builds deterministic paths for local and remote URLs', () => {
    const local = processPath('/_ipx/', '/_ipx/f_webp&w_300/images/hero.png');
    expect(local).toBe('localhost/images/f_webp-w_300/hero.png');
    assertContained(local);

    const remoteA = processPath('/_ipx/', '/_ipx/f_webp&w_300/https://example.com/photos/pic.jpg?v=1');
    const remoteB = processPath('/_ipx/', '/_ipx/f_webp&w_300/https://example.com/photos/pic.jpg?v=2');
    expect(remoteA).toMatch(/^example\.com\/photos\/f_webp-w_300\/pic_[\w-]+\.jpg$/);
    expect(remoteA).not.toBe(remoteB);
    assertContained(remoteA);
    assertContained(remoteB);
  });

  it('supports multi-segment custom ipxPrefix', () => {
    const out = processPath('/cdn/img/', '/cdn/img/w_100/avatar.png');
    expect(out).toBe('localhost/w_100/avatar.png');
    assertContained(out);
  });

  it('safely hashes traversal, backslash, colon, null-byte, and malformed percent payloads', () => {
    const payloads = [
      '/_ipx/w_100/../../etc/passwd',
      '/_ipx/w_100/%2e%2e/%2e%2e/etc/passwd',
      '/_ipx/w_100/%252e%252e/%252e%252e/etc/passwd',
      '/_ipx/w_100/..%5c..%5csecret.txt',
      '/_ipx/../../w_100/image.png',
      '/_ipx/w_100/..:..:etc:passwd',
      '/_ipx/w_100/image.png%00.jpg',
      '/_ipx/w_100/foo/..',
      '/_ipx/w_100/%E0%A4%A',
    ];

    for (const payload of payloads) {
      const out = processPath('/_ipx/', payload);
      assertContained(out);
    }
  });

  it('caps overly long filename and path segments', () => {
    const longSegment = 'a'.repeat(300);
    const out = processPath('/_ipx/', `/_ipx/w_100/${longSegment}/${longSegment}.png`);
    assertContained(out);
    for (const segment of out.split('/')) {
      expect(segment.length).toBeLessThanOrEqual(110);
    }
  });
});
