// The game a landing page opens with (play.tsx). As drawn its button is a
// link to the game. Here a tap starts the game in place: the button says at
// once that it is loading, the game's frame is made then and no sooner, so
// the page loads nothing of the game until it is asked for and its sound
// starts only after a tap, and the frame covers the picture once its page has
// arrived, where the game says the rest of its own loading. A bar under the
// frame, which a finger can scroll the page by, stops the game and leads to
// the box that makes one.
//
// The page counts two things (@yaks/visits/funnel-step `played`): that the
// game was started, and that it is still being played a minute and three
// minutes on, timed only while the page shows. It sends the page's path and
// those seconds, and nothing of the browser or the person.
//
// Where the game says when its player can first move (`data-play-ready`), the
// page also counts each start and the one way its wait ended (`waiting`),
// posted with no cookie (`waitPost`).

/** The seconds of play the page says. */
export let MARKS = [0, 60, 180]

/** The marks passed going from `was` seconds played to `now`. */
export let passed = (was, now) => MARKS.filter((m) => m > was && m <= now)

/** The post that counts a wait: the page's path, how it stands and the
 * seconds, and `test` from an agent's check, which the page's own address or
 * an automated browser says. It carries no cookie, and of the page's address
 * only its origin, so nothing in it says whose it is. */
export let waitPost = (said, { pathname, search }, automated = false) => {
  let test = automated ||
    new URLSearchParams(search).get('utm_source') == 'agent-check'
  return {
    method: 'POST',
    body: [pathname, ...said, ...test ? ['test'] : []].join(' '),
    credentials: 'omit',
    referrerPolicy: 'origin',
    keepalive: true,
  }
}

let sent = (root) => {
  let doc = root.ownerDocument
  let at = doc.querySelector('script[data-yak-at]')?.dataset.yakAt || '/'
  let to = new URL(`${at}api/played`, location.href).href
  return (...said) => {
    if (said.length > 1) {
      fetch(to, waitPost(said, location, navigator.webdriver)).catch(() => {})
      return
    }
    let body = `${location.pathname} ${said[0]}`
    navigator.sendBeacon?.(to, body) ||
      fetch(to, { method: 'POST', body, keepalive: true }).catch(() => {})
  }
}

/** What a game posts to the page around it, once, when its player can first
 * move: `parent.postMessage({ type: 'game:ready' }, 'https://yaks.app')`. */
export let READY = 'game:ready'

/** Count one start of the game in `frame`: that it was tapped, then the first
 * of these to happen, with the seconds since the tap: the game said it is
 * `ready`, the person `stopped` it (the function returned), or the page was
 * `left`. Only this frame's own window, at the game's own `origin`, can say it
 * is ready. A page put away without a `pagehide`, as when a phone ends the
 * browser, says no ending: its start stays a tap with none. */
export let waiting = (frame, { origin, say, win, now }) => {
  let from = now(), open = true
  let end = (how) => {
    if (!open) return
    open = false
    win.removeEventListener('message', heard)
    win.removeEventListener('pagehide', left)
    say(how, Math.round((now() - from) / 100) / 10)
  }
  let left = () => end('left')
  let heard = (e) => {
    if (
      e.source == frame.contentWindow && e.origin == origin &&
      e.data?.type == READY
    ) end('ready')
  }
  win.addEventListener('message', heard)
  win.addEventListener('pagehide', left)
  say('tapped', 0)
  return () => end('stopped')
}

/** @param {Element} root @param {(...said: any[]) => void} [say]
 * @param {{ win?: EventTarget, now?: () => number }} [on] */
export let play = (
  root,
  say,
  { win = globalThis, now = () => performance.now() } = {},
) => {
  let stage = root.querySelector('[data-play]')
  if (!stage) return
  say ??= sent(root)
  let doc = root.ownerDocument
  let view = stage.querySelector('[data-play-view]')
  let go = stage.querySelector('[data-play-go]')
  let note = stage.querySelector('[data-play-note]')
  let loading = stage.querySelector('[data-play-loading]')
  let bar = stage.querySelector('[data-play-bar]')
  let frame, clock, stopped, seconds = -1

  // A second of play is a second the page showed the game.
  let tick = () => {
    if (doc.hidden) return
    for (let mark of passed(seconds, seconds + 1)) say(mark)
    seconds++
  }

  let stop = () => {
    clearInterval(clock)
    stopped?.()
    stopped = undefined
    frame?.remove()
    frame = undefined
    delete stage.dataset.playing
    delete stage.dataset.loading
    bar.hidden = loading.hidden = true
    go.hidden = note.hidden = false
  }

  let start = () => {
    if (frame) return
    stage.dataset.loading = ''
    go.hidden = note.hidden = true
    bar.hidden = loading.hidden = false
    frame = doc.createElement('iframe')
    frame.className = 'Home_PlayFrame'
    frame.title = stage.dataset.playName
    frame.allow = 'autoplay; fullscreen; gamepad'
    frame.addEventListener('load', () => {
      delete stage.dataset.loading
      stage.dataset.playing = ''
      frame?.focus()
    }, { once: true })
    frame.src = stage.dataset.play
    if ('playReady' in stage.dataset) {
      let { origin } = new URL(stage.dataset.play)
      stopped = waiting(frame, { origin, say, win, now })
    }
    view.append(frame)
    stage.scrollIntoView({ block: 'start' })
    // Each mark is said once a page, however often the game is started.
    if (seconds < 0) tick()
    clock = setInterval(tick, 1000)
  }

  go.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey) return
    e.preventDefault()
    start()
  })
  stage.querySelector('[data-play-stop]')?.addEventListener('click', stop)
  // The box is the next thing: going to it ends the game.
  stage.querySelector('[data-play-own]')?.addEventListener('click', stop)
}
