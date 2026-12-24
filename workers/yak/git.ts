// The platform's Git door and daily repair cadence. Its store words live in
// @yaks/directory/directory-vocab. The directory seeds the repair wake with its other
// schedules. Both the deploy and repair effects run through facets/directory-git.ts.

/** When the repair pass runs. Its own hour: it reads every deploy there is,
 * and the trash sweep is already walking every app at 4:20. */
export let DAILY = '50 4 * * *'
