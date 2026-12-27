/** Published version, set at build time (vite.config.ts); null in a local build. */
declare const __APP_VERSION__: { number: string; commit: string; builtAt: string } | null;

export const APP_VERSION = __APP_VERSION__;
