// esbuild flags tsup's chunk-ordering `import './chunk.js'` lines as ignored under sideEffects: false; they are inert.
// The Svelte component ships as source the app compiles, so it counts at its source size; `$app/*` is SvelteKit's.
const modifyEsbuildConfig = (config) => ({
  ...config,
  logOverride: { 'ignored-bare-import': 'silent' },
  loader: { ...config.loader, '.svelte': 'text' },
  external: [...(config.external ?? []), '$app/*'],
})

export default [
  ['core', 'dist/index.js', '9.4 kB'],
  ['core: createAnalytics only', 'dist/index.js', '8 kB', '{ createAnalytics }'],
  ['core: tree-shaken to createConsentController', 'dist/index.js', '1.5 kB', '{ createConsentController }'],
  ['auto-tracking', 'dist/auto-tracking.js', '2.4 kB'],
  ['banner', 'dist/banner.js', '4.8 kB'],
  ['react', 'dist/react/index.js', '2.7 kB'],
  ['next', 'dist/next.js', '2.5 kB'],
  ['react/banner', 'dist/react/banner.js', '5 kB'],
  ['vue', 'dist/vue.js', '2.7 kB'],
  ['vue/banner', 'dist/vue/banner.js', '5.1 kB'],
  ['svelte', 'dist/svelte.js', '2.5 kB'],
  ['sveltekit', 'dist/sveltekit.js', '2.5 kB'],
  ['svelte/banner', 'dist/svelte/banner.js', '5 kB'],
  ['solid', 'dist/solid.js', '2.6 kB'],
  ['solidstart', 'dist/solidstart.js', '2.7 kB'],
  ['solid/banner', 'dist/solid/banner.js', '5 kB'],
  ['tanstack-start', 'dist/tanstack-start.js', '2.5 kB'],
  ['astro', 'dist/astro.js', '1.5 kB'],
  ['angular', 'dist/angular.js', '2.7 kB'],
  ['angular/banner', 'dist/angular/banner.js', '5.2 kB'],
  ['providers/ga4', 'dist/providers/ga4.js', '2.5 kB'],
  ['providers/meta', 'dist/providers/meta.js', '2.5 kB'],
  ['providers/tiktok', 'dist/providers/tiktok.js', '2.2 kB'],
  ['providers/gtm', 'dist/providers/gtm.js', '2 kB'],
  ['providers/google-ads', 'dist/providers/google-ads.js', '2 kB'],
  ['providers/clarity', 'dist/providers/clarity.js', '1.2 kB'],
  ['providers/linkedin', 'dist/providers/linkedin.js', '1.3 kB'],
  ['providers/contentsquare', 'dist/providers/contentsquare.js', '1.3 kB'],
  ['providers/posthog', 'dist/providers/posthog.js', '1.2 kB'],
  ['providers/sentry', 'dist/providers/sentry.js', '1.2 kB'],
  ['providers/shopify', 'dist/providers/shopify.js', '1.9 kB'],
  ['server', 'dist/server/index.js', '2.8 kB'],
  ['server/meta', 'dist/server/meta.js', '1.5 kB'],
  ['server/tiktok', 'dist/server/tiktok.js', '1.4 kB'],
  ['server/sgtm', 'dist/server/sgtm.js', '1.6 kB'],
  ['script tag', 'dist/consentlayer.global.js', '19.7 kB'],
  ['script tag banner', 'dist/consentlayer-banner.global.js', '5.2 kB'],
]
  .map(([name, path, limit, imports]) => ({ name, path, limit, import: imports, modifyEsbuildConfig }))
  .concat({
    name: 'providers/shopify with its SDK',
    path: 'dist/providers/shopify.js',
    limit: '4.3 kB',
    modifyEsbuildConfig: (config) => {
      const modified = modifyEsbuildConfig(config)
      return { ...modified, external: modified.external.filter((name) => name !== '@shopify/hydrogen-react') }
    },
  })
