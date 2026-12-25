// A dashboard page moves onto the deploy serving yaks.app now, rather than
// running the code it was drawn with for as long as it stays open (T-147003),
// and never by reloading under the person (T-3497).
//
// The page wears the deploy that drew it (pages.ts `documented`), and asks
// /login/who which deploy answers now: as it comes back into view, at most
// once a minute; as the network comes back; and as its socket opens again
// (`yak-reconnect`, the Operator's chat), which every deploy makes it do.
//
// A newer deploy is taken at the next link the person follows to another
// page: this script holds the page (`data-stays`), so the navigator
// (@yaks/ui/navigate) loads that page whole from the new deploy instead of
// laying it over this one in place. A press the page draws itself (the
// Operator's chat and an app beside it) is not leaving, and stays instant.
// Until then the page carries on as drawn; nothing reloads it.
//
// Whether a newer deploy answers is also the page's to ask
// (`Symbol.for('yaks.outlived')`): a view that fails to draw what the newer
// deploy answered moves onto it at once (@yaks/dashboard/page-graph).
{
  let script = document.currentScript
  let mine = script?.dataset.deploy
  let drawn = Date.parse(script?.dataset.deployAt ?? '')

  let newer = async () => {
    if (!mine) return false
    if (script.hasAttribute('data-stays')) return true
    let response = await fetch('/login/who', { cache: 'no-store' })
      .catch(() => null)
    if (!response?.ok) return false
    let now = (await response.json()).deploy
    if (!now?.id || now.id == mine || !(Date.parse(now.at) > drawn)) {
      return false
    }
    script.setAttribute('data-stays', '')
    return true
  }
  self[Symbol.for('yaks.outlived')] = newer

  let asking = false
  let ask = async () => {
    if (asking) return
    asking = true
    try {
      await newer()
    } finally {
      asking = false
    }
  }

  let seen = Date.now()
  let returned = () => {
    if (document.visibilityState != 'visible') return
    if (Date.now() - seen < 60000) return
    seen = Date.now()
    ask()
  }
  document.addEventListener('visibilitychange', returned)
  addEventListener('pageshow', (e) => e.persisted && returned())
  addEventListener('online', ask)
  addEventListener('yak-reconnect', ask)
}
