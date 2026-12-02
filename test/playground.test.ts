import { fileURLToPath } from 'node:url';
import { loadNuxt } from '@nuxt/kit';
import { describe, it, expect } from 'vitest';

const playgroundDir = fileURLToPath(new URL('../playground', import.meta.url));
const modulePath = fileURLToPath(new URL('../src/module', import.meta.url));

interface NitroLike {
  options: {
    handlers: Array<{ route?: string; handler: string }>;
    runtimeConfig: {
      ipx?: {
        maxAge?: number;
        fs?: { maxAge?: number } | false;
        http?: { maxAge?: number; ignoreCacheControl?: boolean } | false;
      };
      [key: string]: unknown;
    };
  };
}

describe('playground @nuxt/image integration', () => {
  it('registers middleware without route, preserves @nuxt/image /_ipx/** handler, and overrides IPX cache config', async () => {
    const nuxt = await loadNuxt({ cwd: playgroundDir, ready: false });
    let nitroInstance: NitroLike | undefined;
    nuxt.hook('nitro:init', (nitro) => {
      nitroInstance = nitro;
    });

    try {
      await nuxt.ready();
      const cacheMiddleware = nuxt.options.serverHandlers.find((h) =>
        h.handler.includes('runtime/server/middleware')
      );
      expect(cacheMiddleware).toBeDefined();
      expect(cacheMiddleware!.middleware).toBe(true);
      expect(cacheMiddleware!.route).toBeUndefined();

      const ipxHandler = nitroInstance?.options.handlers.find((h) => h.route?.startsWith('/_ipx'));
      expect(ipxHandler).toBeDefined();
      expect(ipxHandler!.handler).toContain('runtime/server/routes/_ipx');

      expect(nuxt.options.routeRules?.['/_ipx/**']?.headers?.['cache-control']).toBe(
        'public, max-age=10, s-maxage=10, no-transform'
      );

      expect(nitroInstance?.options.runtimeConfig?.ipx).toMatchObject({
        maxAge: 10,
        fs: { maxAge: 10 },
        http: { maxAge: 10, ignoreCacheControl: true },
      });
    } finally {
      await nuxt.close();
    }
  });

  it.each([
    ['nuxt-ipx-cache first', [modulePath, '@nuxt/image']],
    ['@nuxt/image first', ['@nuxt/image', modulePath]],
  ])(
    'overrides explicit image.ipx cache settings regardless of module order (%s)',
    async (_label, modules) => {
      const overrides = {
        modules,
        image: {
          domains: ['fastly.picsum.photos'],
          ipx: {
            maxAge: 3600,
            fs: { maxAge: 1800 },
            http: { maxAge: 300, ignoreCacheControl: false },
          },
        },
        ipxCache: {
          maxAge: 45,
        },
      };
      const nuxt = await loadNuxt({
        cwd: playgroundDir,
        ready: false,
        overrides,
      });
      let nitroInstance: NitroLike | undefined;
      nuxt.hook('nitro:init', (nitro) => {
        nitroInstance = nitro;
      });

      try {
        await nuxt.ready();
        const cacheMiddleware = nuxt.options.serverHandlers.find((h) =>
          h.handler.includes('runtime/server/middleware')
        );
        expect(cacheMiddleware).toBeDefined();
        expect(cacheMiddleware!.route).toBeUndefined();

        const ipxHandler = nitroInstance?.options.handlers.find((h) => h.route?.startsWith('/_ipx'));
        expect(ipxHandler).toBeDefined();
        expect(ipxHandler!.handler).toContain('runtime/server/routes/_ipx');

        expect(nitroInstance?.options.runtimeConfig?.ipx).toMatchObject({
          maxAge: 45,
          fs: { maxAge: 45 },
          http: { maxAge: 45, ignoreCacheControl: true },
        });
      } finally {
        await nuxt.close();
      }
    }
  );
});
