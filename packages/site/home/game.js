// The game a landing page opens with (play.tsx). Its button is a link that
// opens the game as its own page: a game and a page around it hold more than
// a phone gives one page, and it closed both. This plays the clip over the
// picture and counts the tap.
//
// A tap posts the page's path and that the game was started
// (@yaks/visits/funnel-step `played`), and, with no cookie, that it was
// tapped (`tapPost`). Neither says who.

/** The post that counts a tap: the page's path, and `test` from an agent's
 * check, which the page's own address or an automated browser says. It
 * carries no cookie, and of the page's address only its origin, so nothing in
 * it says whose it is. */
export let tapPost = ({ pathname, search }, automated = false) => {
  let test = automated ||
    new URLSearchParams(search).get('utm_source') == 'agent-check'
  return {
    method: 'POST',
    body: `${pathname} tapped 0${test ? ' test' : ''}`,
    credentials: 'omit',
    referrerPolicy: 'origin',
    keepalive: true,
  }
}

let sent = (root) => {
  let at = root.ownerDocument.querySelector('script[data-yak-at]')
    ?.dataset.yakAt || '/'
  let to = new URL(`${at}api/played`, location.href).href
  return () => {
    fetch(to, tapPost(location, navigator.webdriver)).catch(() => {})
    navigator.sendBeacon?.(to, `${location.pathname} 0`)
  }
}

/** @param {Element} root @param {() => void} [say]
 * @param {{ still?: boolean }} [on] */
export let play = (
  root,
  say,
  { still = globalThis.matchMedia?.('(prefers-reduced-motion)').matches } = {},
) => {
  let stage = root.querySelector('[data-play]')
  if (!stage) return
  say ??= sent(root)
  stage.querySelector('[data-play-go]').addEventListener('click', () => say())
  // Muted before it has a source: a phone plays no other clip by itself.
  let clip = stage.querySelector('[data-play-clip]')
  if (still || !clip) return
  clip.muted = true
  clip.setAttribute('src', clip.dataset.playClip)
  clip.play?.()?.catch(() => {})
}
