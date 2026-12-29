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

/** The seconds of play the page says. */
export let MARKS = [0, 60, 180]

/** The marks passed going from `was` seconds played to `now`. */
export let passed = (was, now) => MARKS.filter((m) => m > was && m <= now)

let sent = (root) => {
  let doc = root.ownerDocument
  let at = doc.querySelector('script[data-yak-at]')?.dataset.yakAt || '/'
  let to = new URL(`${at}api/played`, location.href).href
  return (seconds) => {
    let body = `${location.pathname} ${seconds}`
    navigator.sendBeacon?.(to, body) ||
      fetch(to, { method: 'POST', body, keepalive: true }).catch(() => {})
  }
}

export let play = (root, say) => {
  let stage = root.querySelector('[data-play]')
  if (!stage) return
  say ??= sent(root)
  let doc = root.ownerDocument
  let view = stage.querySelector('[data-play-view]')
  let go = stage.querySelector('[data-play-go]')
  let note = stage.querySelector('[data-play-note]')
  let loading = stage.querySelector('[data-play-loading]')
  let bar = stage.querySelector('[data-play-bar]')
  let frame, clock, seconds = -1

  // A second of play is a second the page showed the game.
  let tick = () => {
    if (doc.hidden) return
    for (let mark of passed(seconds, seconds + 1)) say(mark)
    seconds++
  }

  let stop = () => {
    clearInterval(clock)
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
