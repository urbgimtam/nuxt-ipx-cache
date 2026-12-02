import { defineEventHandler } from "h3";
import { useRuntimeConfig } from "nitropack/runtime";
import { createIPXCacheMiddleware } from "./handler.js";
let handler;
export default defineEventHandler((event) => {
  if (!handler) {
    const { ipxCache: config } = useRuntimeConfig(event);
    handler = createIPXCacheMiddleware(config);
  }
  return handler(event);
});
