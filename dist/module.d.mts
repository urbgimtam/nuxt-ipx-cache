import * as _nuxt_schema from '@nuxt/schema';

interface ModuleOptions {
    /** Max cache age in seconds before getting deleted from disk. (default 1 day) */
    maxAge?: number;
    /** Image cache location relative to `process.cwd()`. (defaults to `.cache/ipx`) */
    cacheDir?: string;
    /** IPX handler endpoint, leave blank to use `@nuxt/image` default: `/_ipx/*` */
    ipxPrefix?: string;
}
declare const _default: _nuxt_schema.NuxtModule<ModuleOptions, ModuleOptions, false>;

export { _default as default };
export type { ModuleOptions };
