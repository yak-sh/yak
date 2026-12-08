// Where the extension's side panel opens yaks.app's Operator chat.

/** yaks.app's own origin, which the manifest may reach. */
export let ORIGIN = 'https://yaks.app'

/** The Operator chat the side panel frames, for the extension at `parent`:
 * yaks.app opens it signed in as the person is there, in their own space. */
export let chatAt = (parent: string): string =>
  `${ORIGIN}/_operator-panel?${new URLSearchParams({ parent })}`
