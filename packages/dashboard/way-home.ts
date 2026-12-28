/**
 * The way back to a space's Dashboard from an app it opened in the same
 * home-screen window (./space-home.ts): a tab of the app's side-car, shown
 * only there. An app saved to a home screen by itself, or open in a browser
 * tab, has none.
 *
 * @module
 */

/** What a window keeps once it has shown the Dashboard. */
export let FROM_HOME = 'yaks:dashboard'

/** The side-car tab's name. */
export let HOME = 'dashboard'

type Win = {
  origin?: string
  location: Pick<Location, 'origin' | 'pathname' | 'assign'>
  navigator?: { standalone?: boolean }
  matchMedia?: (query: string) => { matches: boolean }
  sessionStorage?: Pick<Storage, 'getItem'>
  document?: { referrer?: string }
}

/** Whether `win` is a home-screen window that came from the Dashboard. A
 * sandboxed app shares no storage with it, so it reads where it was opened
 * from. */
export let fromHome = (win: Win): boolean => {
  let { location } = win
  if (location.pathname == '/') return false
  if (
    !win.navigator?.standalone &&
    !win.matchMedia?.('(display-mode: standalone)').matches
  ) return false
  if (win.origin == 'null') {
    return win.document?.referrer == location.origin + '/'
  }
  try {
    return win.sessionStorage?.getItem(FROM_HOME) == '1'
  } catch {
    return false
  }
}

/** Show the tab in the side-car `car` where there is a Dashboard to go back
 * to, and go there when it is pressed. */
export let bindHome = (
  car: HTMLElement,
  win: Win = car.ownerDocument.defaultView as unknown as Win,
): void => {
  let tab = car.querySelector<HTMLElement>(`[data-item="${HOME}"]`)
  if (!tab || !fromHome(win)) return
  tab.hidden = false
  car.addEventListener('sidecar-press', (e) => {
    if ((e as CustomEvent<{ name: string }>).detail.name == HOME) {
      win.location.assign(win.location.origin + '/')
    }
  })
}
