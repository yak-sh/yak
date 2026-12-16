/**
 * Motion a page waits on. Something taken away (a row removed, a toast
 * dismissed) first plays its way out: `leave` marks it `data-leaving`, which
 * derived.css fades and closes the gap on its motion tokens,
 * and answers once that has played, so the caller takes it away then. A
 * row a redraw drops from a list that changes as a person watches
 * (`data-arrive`) leaves this way by itself (./navigate.ts `morph`).
 * A reader who asks for less motion has no way out to wait for.
 *
 * @module
 */

/** The mark of something on its way out. */
export let LEAVING = 'data-leaving'

/** The mark of a list whose rows arrive and leave as a person watches. */
export let ARRIVE = 'data-arrive'

/** Run after the element's finite animations settle, immediately when
 * there are none. Ignore continuous effects such as a breathing pulse. */
export let afterMotion = (
  el: Element,
  run: () => void,
): Promise<void> | undefined => {
  let ends = (el.getAnimations?.() ?? []).filter((a) =>
    a.effect?.getTiming().iterations != Infinity
  )
  if (ends.length) {
    return Promise.allSettled(ends.map((a) => a.finished)).then(run)
  }
  run()
}

/** Mark `el` leaving and call `gone` once its way out has played: at once,
 * in the same turn, where there is nothing to play. A leave taken back
 * (`stay`) before then is never gone. */
export let depart = (el: Element, gone: () => void): void => {
  el.setAttribute(LEAVING, '')
  void afterMotion(el, () => {
    if (el.hasAttribute(LEAVING)) gone()
  })
}

/** Mark `el` leaving, and answer once its way out has played. */
export let leave = (el?: Element | null): Promise<void> =>
  new Promise((done) => {
    if (el?.isConnected) depart(el, done)
    else done()
  })

/** Take a leave back: what was going stays, as when its removal is refused. */
export let stay = (el?: Element | null): void => {
  el?.removeAttribute(LEAVING)
}
