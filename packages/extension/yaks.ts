// Where the extension's side panel opens yaks.app's Operator chat.

/** yaks.app's own origin, which the manifest may reach. */
export let ORIGIN = 'https://yaks.app'

/** The Operator chat the side panel frames, for the extension at `parent`:
 * yaks.app opens it signed in as the person is there, in their own space. */
export let chatAt = (parent: string): string =>
  `${ORIGIN}/_operator-panel?${new URLSearchParams({ parent })}`

/// signingIn('https://yaks.app/login/code') -> true
/// signingIn('') -> true
/// signingIn('https://yaks.app/checks/operator') -> false
/** Whether a tab is still on its way through yaks.app's sign-in: on its
 * pages, or not yet at any address. The chat opens again once the person is
 * past it. */
export let signingIn = (url = ''): boolean =>
  !url || url == 'about:blank' ||
  /^https:\/\/yaks\.app\/login(?:[/?#]|$)/.test(url)
