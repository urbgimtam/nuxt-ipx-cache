import { defineEventHandler } from 'h3';
import { useRuntimeConfig } from 'nitropack/runtime';

import { createIPXCacheMiddleware } from './handler';

let handler: ReturnType<typeof createIPXCacheMiddleware> | undefined;

export default defineEventHandler((event) => {
  if (!handler) {
    const { ipxCache: config } = useRuntimeConfig(event);
    handler = createIPXCacheMiddleware(config);
  }
  return handler(event);
});
