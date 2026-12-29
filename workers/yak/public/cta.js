// A page's own steps, counted from the page (@yaks/visits/funnel-step): its
// visit, once the page runs, posts its path to /api/loaded (`loaded`), so a
// fetch that never runs the page is no visitor, on a home page and on an app's
// own page, where an app's badge or line may have led; and a click on an
// element carrying `data-cta` posts that name to /api/click (`clicked`).
// The first letters a person puts in a box that starts a build (`name=say`)
// post the page's path to /api/typed (`typed`), once a page and never the words;
// the yak's own typing there is no person's, and its events are not trusted.
// Nothing else is sent. All go to the page's own mount (`data-yak-at`): the
// home app at its space's address has a `<base>` naming the apex, which refuses
// another origin's post. A beacon outlives the page it leaves, so a click that
// opens /login is counted too; where there is no beacon, or the browser will
// not queue one, as an app's in-app browser may not, a keepalive fetch outlives
// it alike. A block, so its names stay out of the page's other classic scripts.
{
  let at = document.querySelector('script[data-yak-at]')?.dataset.yakAt || '/'
  let door = (name) => new URL(`${at}api/${name}`, location.href).href
  let send = (to, body) =>
    navigator.sendBeacon?.(to, body) ||
    fetch(to, { method: 'POST', body, keepalive: true }).catch(() => {})
  send(door('loaded'), location.pathname)
  let typed = (e) => {
    if (!e.isTrusted || e.target.name != 'say') return
    removeEventListener('input', typed)
    send(door('typed'), location.pathname)
  }
  addEventListener('input', typed)
  addEventListener('click', (e) => {
    let name = e.target.closest?.('[data-cta]')?.dataset.cta
    if (name) send(door('click'), name)
  })
}
