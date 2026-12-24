// Going to sign in from a home page (T-6552): a press of a link to the
// sign-in (/login) opens it in the hero, not as another page. The sections
// under the hero drop and fade away, the sky turns once around as a touch on
// the sun or the moon turns it (sky.js `sky-turn`), the hero's words go up
// and out, the yak hops for joy, and the sign-in's words come in where they
// were: the sign-in page's own words, fetched (workers/yak signin-pages.ts
// `door`), so its fields, its codes and where it sends are the page's and
// nothing here. The sign-in's words take the room the hero's had, so the
// yak, his line and the ground under the sky stay where they were. The
// address becomes the sign-in's, so Back brings the home page back the way
// it went, and a link to the sign-in opens it whole. A press of Sign in or
// Sign up while the sign-in stands there puts the cursor in its box.
//
// For anyone who asks for less motion the words cross-fade and nothing
// drops, hops or turns. A press with a key held, of a link to somewhere
// else, or by somebody signed in (whom the sign-in sends on) is the
// browser's.
{
  let hero = document.querySelector('.Story_Hero .Home_Words')
  let slot = document.querySelector('.Story_Hero .Hello_Yak')
  // what is marked while the sign-in stands in the hero (style.css)
  let page = hero?.closest('.Story_Page')
  let calm = matchMedia('(prefers-reduced-motion: reduce)')
  let home = document.title
  // ms the words take to go, and what was under the hero to come back
  let LEAVE = 450, BACK = 550

  let wait = (ms) => new Promise((r) => setTimeout(r, calm.matches ? 0 : ms))

  // The sign-in at `href` as its page draws it: its title and its words,
  // or nothing where it sends this browser somewhere else.
  let held = new Map()
  let fetched = (href) => {
    if (!held.has(href)) {
      held.set(
        href,
        fetch(href, { headers: { accept: 'text/html' } }).then(async (r) => {
          let to = new URL(r.url)
          if (!r.ok || to.pathname != '/login') return null
          let page = new DOMParser().parseFromString(
            await r.text(),
            'text/html',
          )
          let words = page.querySelector('.Door_Words')
          return words && { title: page.title, words }
        }).catch(() => null),
      )
    }
    return held.get(href).then((door) => {
      if (!door) held.delete(href)
      return door
    })
  }

  // The words as the page would run them: a script parsed into another
  // document never runs, so each is written again.
  let placed = (words) => {
    let shown = document.importNode(words, true)
    for (let old of shown.querySelectorAll('script')) {
      let s = document.createElement('script')
      s.textContent = old.textContent
      old.replaceWith(s)
    }
    return shown
  }

  let field = () => open?.words?.querySelector('input:not([type=hidden])')

  // he hops where he is: in his seat, or out in the margin (wander.js)
  let cheer = () => {
    let yak = document.querySelector('.Wander') ?? slot
    if (!yak || calm.matches) return
    yak.dataset.cheer = ''
    setTimeout(() => delete yak.dataset.cheer, 1200)
  }

  // The sign-in is private even when it occupies the home document.
  let privateDoor = (on) => {
    document.documentElement.toggleAttribute('data-replay-paused', on)
    document.dispatchEvent(new Event('yak-replay-privacy'))
  }

  let open = null
  let enter = async (href, push) => {
    if (open) return
    let coming = fetched(href)
    open = { href }
    if (scrollY > 0) {
      scrollTo({ top: 0, behavior: calm.matches ? 'instant' : 'smooth' })
    }
    page.dataset.door = 'leaving'
    dispatchEvent(new Event('sky-turn'))
    let [door] = await Promise.all([coming, wait(LEAVE)])
    if (!door || !open) {
      // what the browser would have done
      delete page.dataset.door
      open = null
      if (push) location.assign(href)
      return
    }
    privateDoor(true)
    open.words = placed(door.words)
    let room = hero.getBoundingClientRect().height
    // over his seat and the line, as the hero's own words were
    if (slot?.parentElement == hero) slot.before(open.words)
    else hero.append(open.words)
    page.dataset.door = 'in'
    // the room the hero's words leave, given to the sign-in's (style.css)
    let left = room - hero.getBoundingClientRect().height
    if (left > 0) {
      let { height } = open.words.getBoundingClientRect()
      open.words.style.setProperty('--room', `${height + left}px`)
    }
    document.title = door.title
    if (push) history.pushState({ door: href }, '', href)
    cheer()
    field()?.focus({ preventScroll: true })
  }

  let leave = async () => {
    if (!open?.words) return
    let { words } = open
    page.dataset.door = 'closing'
    document.title = home
    dispatchEvent(new Event('sky-turn'))
    await wait(LEAVE)
    words.remove()
    open = null
    privateDoor(false)
    page.dataset.door = 'back'
    await wait(BACK)
    if (page.dataset.door == 'back') delete page.dataset.door
  }

  // a plain press of a link to the sign-in
  let toDoor = (e) => {
    if (
      e.defaultPrevented || e.button != 0 ||
      e.metaKey || e.ctrlKey || e.shiftKey || e.altKey
    ) return
    let a = e.target.closest?.('a[href]')
    if (!a || a.target && a.target != '_self') return
    let to = new URL(a.getAttribute('href'), location.href)
    return to.origin == location.origin && to.pathname == '/login' && to
  }

  if (hero && page) {
    addEventListener('click', (e) => {
      let to = toDoor(e)
      // another sign-in than the one standing is the browser's
      if (to && (!open || to.href == open.href)) {
        e.preventDefault()
        if (!open) return enter(to.href, true)
        cheer()
        field()?.focus({ preventScroll: true })
        return
      }
      // the sign-in's way home, while it stands in the hero, is Back
      let a = open?.words && e.target.closest?.('a[href]')
      if (
        a && open.words.contains(a) &&
        new URL(a.getAttribute('href'), location.href).href ==
          new URL('/', location.href).href
      ) {
        e.preventDefault()
        history.back()
      }
    })
    addEventListener('popstate', (e) => {
      let href = e.state?.door
      if (href) enter(href, false)
      else leave()
    })
  }
}
