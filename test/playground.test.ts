import { fileURLToPath } from 'node:url';
import { loadNuxt } from '@nuxt/kit';
import { describe, it, expect } from 'vitest';

const playgroundDir = fileURLToPath(new URL('../playground', import.meta.url));
const modulePath = fileURLToPath(new URL('../src/module', import.meta.url));

interface NitroLike {
  options: {
    handlers: Array<{ route?: string; handler: string }>;
  };
}

describe('playground @nuxt/image integration', () => {
  it('registers middleware without route and preserves @nuxt/image /_ipx/** handler', async () => {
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
    } finally {
      await nuxt.close();
    }
  });

  it('allows @nuxt/image to register /_ipx/** even when nuxt-ipx-cache is listed first', async () => {
    const nuxt = await loadNuxt({
      cwd: playgroundDir,
      ready: false,
      overrides: {
        modules: [modulePath, '@nuxt/image'],
      },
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
    } finally {
      await nuxt.close();
    }
  });
});
