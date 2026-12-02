import defu from 'defu';

import { addServerHandler, addServerImports, createResolver, defineNuxtModule } from '@nuxt/kit';

export interface ModuleOptions {
  /** Max cache age in seconds before getting deleted from disk. (default 1 day) */
  maxAge?: number;
  /** Image cache location relative to `process.cwd()`. (defaults to `.cache/ipx`) */
  cacheDir?: string;
  /** IPX handler endpoint, leave blank to use `@nuxt/image` default: `/_ipx/*` */
  ipxPrefix?: string;
}

interface IPXRuntimeStorageConfig {
  maxAge?: number;
  ignoreCacheControl?: boolean;
  [key: string]: unknown;
}

interface IPXRuntimeConfig {
  maxAge?: number;
  fs?: IPXRuntimeStorageConfig | false;
  http?: IPXRuntimeStorageConfig | false;
  [key: string]: unknown;
}

function applyIPXCacheOverride(ipxConfig: unknown, maxAge: number): void {
  if (!ipxConfig || typeof ipxConfig !== 'object') return;
  const target = ipxConfig as IPXRuntimeConfig;
  target.maxAge = maxAge;
  if (target.fs && typeof target.fs === 'object') {
    target.fs.maxAge = maxAge;
  }
  if (target.http && typeof target.http === 'object') {
    target.http.maxAge = maxAge;
    target.http.ignoreCacheControl = true;
  }
}

export default defineNuxtModule<ModuleOptions>({
  meta: {
    name: 'ipx-cache',
    configKey: 'ipxCache',
    compatibility: { nuxt: '^3.x || ^4.x' },
  },

  defaults: {
    maxAge: 60 * 60 * 24,
    cacheDir: '.cache/ipx',
    ipxPrefix: '/_ipx',
  },

  async setup(opts, nuxt) {
    const { resolve } = createResolver(import.meta.url);

    const config = nuxt.options.runtimeConfig;
    config.ipxCache = defu((config.ipxCache ??= <typeof config.ipxCache>{ ...opts }), opts);

    const resolvedMaxAge = Number(config.ipxCache.maxAge ?? opts.maxAge);
    const resolvedPrefix = config.ipxCache.ipxPrefix || opts.ipxPrefix || '/_ipx';
    const normalizedPrefix = resolvedPrefix.replace(/\/+$/, '');

    nuxt.options.routeRules = <typeof nuxt.options.routeRules>defu(nuxt.options.routeRules, {
      [`${normalizedPrefix}/**`]: {
        swr: false,
        cache: false,
        headers: {
          'cache-control': `public, max-age=${resolvedMaxAge}, s-maxage=${resolvedMaxAge}, no-transform`,
        },
      },
    });

    nuxt.hook('modules:done', () => {
      nuxt.hook('nitro:init', (nitro) => {
        applyIPXCacheOverride(nitro.options.runtimeConfig?.ipx, resolvedMaxAge);
        const internalConfig = (nitro.options as { _config?: { runtimeConfig?: { ipx?: unknown } } })._config;
        applyIPXCacheOverride(internalConfig?.runtimeConfig?.ipx, resolvedMaxAge);
      });
    });

    addServerHandler({
      middleware: true,
      handler: resolve('./runtime/server/middleware'),
    });
    addServerImports([{ name: 'createIPXCache', from: resolve('./runtime/server/cache') }]);
  },
});
