import { fileURLToPath } from 'node:url';
import MyModule from '../../../src/module';

export default defineNuxtConfig({
  modules: [MyModule, '@nuxt/image'],
  ipxCache: {
    maxAge: 120,
    cacheDir: fileURLToPath(new URL('./.cache/ipx-test', import.meta.url)),
  },
});
