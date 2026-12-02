import defu from 'defu';
import { defineNuxtModule, createResolver, addServerHandler, addServerImports } from '@nuxt/kit';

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
    const normalizedPrefix = (opts.ipxPrefix || "/_ipx").replace(/\/+$/, "");
    nuxt.options.routeRules = defu(nuxt.options.routeRules, {
      [`${normalizedPrefix}/**`]: {
        swr: false,
        cache: false,
        headers: {
          "cache-control": `public, max-age=${opts.maxAge}, s-maxage=${opts.maxAge}, no-transform`
        }
      }
    });
    addServerHandler({
      middleware: true,
      handler: resolve("./runtime/server/middleware")
    });
    addServerImports([{ name: "createIPXCache", from: resolve("./runtime/server/cache") }]);
  }
});

export { module$1 as default };
