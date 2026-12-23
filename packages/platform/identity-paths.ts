// The identity endpoints exposed in the site navigation.
export let SEARCH = '/login/search'
export let WHO = '/login/who'
/** The person's own invite code, a QR code a friend scans to open their
 * invite link, as an SVG. A page shows it to a person signed in in an
 * `img` whose `data-signed-src` names it: the island fills the `src` only
 * once it knows they are, so a stranger's browser never asks. */
export let INVITE_CODE = '/login/invite.svg'
