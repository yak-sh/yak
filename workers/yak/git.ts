// The platform's daily Git repair cadence. The directory seeds the repair wake
// with its other schedules, and what its firing owes is @yaks/git/effects'.

/** When the repair pass runs. Its own hour: it reads every deploy there is,
 * and the trash sweep is already walking every app at 4:20. */
export let DAILY = '50 4 * * *'
