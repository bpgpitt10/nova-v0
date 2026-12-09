// Which build of the site made a pick. Set at build time from the deploy's git commit
// (Vercel's VERCEL_GIT_COMMIT_SHA); 'dev' on a local server. Saved with every pick and
// locked-in shot so results can be compared before and after a change to the caddie.
declare const __LOOPER_SITE_BUILD__: string

export const SITE_BUILD: string = typeof __LOOPER_SITE_BUILD__ === 'string' ? __LOOPER_SITE_BUILD__ : 'dev'
