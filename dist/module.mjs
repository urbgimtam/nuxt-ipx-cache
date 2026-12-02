import defu from 'defu';
import { defineNuxtModule, createResolver, addServerHandler, addServerImports } from '@nuxt/kit';

function applyIPXCacheOverride(ipxConfig, maxAge) {
  if (!ipxConfig || typeof ipxConfig !== "object") return;
  const target = ipxConfig;
  target.maxAge = maxAge;
  if (target.fs && typeof target.fs === "object") {
    target.fs.maxAge = maxAge;
  }
  if (target.http && typeof target.http === "object") {
    target.http.maxAge = maxAge;
    target.http.ignoreCacheControl = true;
  }
}
const module$1 = defineNuxtModule({
  meta: {
    name: "ipx-cache",
    configKey: "ipxCache",
    compatibility: { nuxt: "^3.x || ^4.x" }
  },
  defaults: {
    maxAge: 60 * 60 * 24,
    cacheDir: ".cache/ipx",
    ipxPrefix: "/_ipx"
  },
  async setup(opts, nuxt) {
    const { resolve } = createResolver(import.meta.url);
    const config = nuxt.options.runtimeConfig;
    config.ipxCache = defu(config.ipxCache ??= { ...opts }, opts);
    const resolvedMaxAge = Number(config.ipxCache.maxAge ?? opts.maxAge);
    const resolvedPrefix = config.ipxCache.ipxPrefix || opts.ipxPrefix || "/_ipx";
    const normalizedPrefix = resolvedPrefix.replace(/\/+$/, "");
    nuxt.options.routeRules = defu(nuxt.options.routeRules, {
      [`${normalizedPrefix}/**`]: {
        swr: false,
        cache: false,
        headers: {
          "cache-control": `public, max-age=${resolvedMaxAge}, s-maxage=${resolvedMaxAge}, no-transform`
        }
      }
    });
    nuxt.hook("modules:done", () => {
      nuxt.hook("nitro:init", (nitro) => {
        applyIPXCacheOverride(nitro.options.runtimeConfig?.ipx, resolvedMaxAge);
        const internalConfig = nitro.options._config;
        applyIPXCacheOverride(internalConfig?.runtimeConfig?.ipx, resolvedMaxAge);
      });
    });
    addServerHandler({
      middleware: true,
      handler: resolve("./runtime/server/middleware")
    });
    addServerImports([{ name: "createIPXCache", from: resolve("./runtime/server/cache") }]);
  }
});

export { module$1 as default };
