import { fileURLToPath } from 'node:url';
import MyModule from '../../../src/module';

const config = {
  modules: [MyModule, '@nuxt/image'],
  image: {
    ipx: {
      maxAge: 999,
      fs: {
        maxAge: 999,
      },
    },
  },
  ipxCache: {
    maxAge: 120,
    cacheDir: fileURLToPath(new URL('./.cache/ipx-test', import.meta.url)),
  },
};

export default defineNuxtConfig(config);
