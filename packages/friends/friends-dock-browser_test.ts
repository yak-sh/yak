import { equal, test } from '@yaks/testing'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { client, WriteRefused } from '@yaks/client'
import type { Bundle } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { graph as fixture } from '../dashboard/page-graph_fixture_test.ts'
import { bindDock, start, type Typed } from '@yaks/friends/friends-dock-browser'
import { DOCK } from '@yaks/friends/friends-dock-view'
import { paneAddress } from '@yaks/friends/friends-pane'
import { LEAVE, PAGE } from '@yaks/ui/navigate'
import { INVITE_PANE } from '@yaks/dashboard/site-nav'
import { sidecarView } from '@yaks/friends/sidecar-view'
import { SIDECAR } from '@yaks/platform/names'
import { sidecar } from '@yaks/ux/sidecar'
import {
  accountWords,
  type Befriended,
  FRIEND_MESSAGES,
  friendRows,
  FRIENDS,
  messageRows,
  messagesOf,
} from '@yaks/dashboard/account-rows'

let ME = 'person-ada'
let online = {
  state: 'online' as const,
  activity: 'active' as const,
  spaces: [],
  apps: [],
}
let friend = (name: string, seen?: Befriended['seen']): Befriended => ({
  person: `person-${name}`,
  name,
  seen,
  shared: [],
})
let FRIENDS_NOW = [friend('bo', online), friend('cy')]
let at = (n: number) => new Date(Date.UTC(2026, 10, 25, 12, n)).toISOString()
let said = (eid: string, from: string, to: string, words: string, n = 0) =>
  messageRows([{
    eid,
    from,
    to,
    words,
    at: at(n),
    read: from == ME,
    operator: false,
  }])

// A page holding the side-car and its friends pane, as the server draws
// them.
let page = () => {
  let html = renderToString(sidecarView({ person: ME, apex: 'yaks.app' }))
  let { document, window } = parseHTML(`<html><body>${html}</body></html>`)
  return {
    document,
    window,
    root: document.getElementById(DOCK)!,
    car: () => sidecar(document.getElementById(SIDECAR)!),
  }
}

// What the person typed to each friend, as a draft desk keeps it.
let typed = () => {
  let kept = new Map<string, string>()
  let drafts: Typed & { kept: Map<string, string> } = {
    kept,
    bind: (field, f) => {
      field.value = kept.get(f) ?? ''
      let type = () => kept.set(f, field.value)
      field.addEventListener('input', type)
      return () => field.removeEventListener('input', type)
    },
    spend: (f) => (kept.delete(f), Promise.resolve(true)),
    restore: (f, text) => void kept.set(f, text),
  }
  return drafts
}

// The tab's graph, holding `rows` as the directory answered them.
let held = async (rows: Bundle[]) => {
  let g = client(loadVocab([accountWords]), [], {
    vault: false,
    wireVault: false,
    provenance: false,
  })
  await g.mutate([...friendRows(ME, FRIENDS_NOW), ...rows])
  return g
}

// A phone's window for `doc`, 844px tall: its history, at a page's own
// address, each entry with the scroll it was left at and whether it
// restores it, and its visual viewport, which `keyboard` shortens by that
// many px; `typing` moves focus into a field or out. The window is its own,
// as what is set on linkedom's is set on globalThis; it is the tab's,
// unless `framed` in another's.
type Entry = { state: unknown; at: string; y?: number; mode?: string }
let phone = (doc: Document, Made: typeof Event, framed = false, hash = '') => {
  let address = new URL(`https://yaks.app/settings${hash}`)
  let steps: Entry[] = [{ state: null, at: address.href }], at = 0
  let visible = 844
  let focused: Element | null = null
  let grew: (() => void)[] = []
  let frames = new Map<number, FrameRequestCallback>(), next = 0
  let view = Object.defineProperties(new EventTarget(), {
    height: { get: () => visible },
    offsetTop: { value: 0 },
    scale: { value: 1 },
  })
  let target = new EventTarget()
  let go = (to: number) => {
    if (to < 0 || to >= steps.length) return
    steps[at].y = win.scrollY
    at = to
    address.href = steps[at].at
    if (steps[at].mode != 'manual') win.scrollY = steps[at].y ?? 0
    target.dispatchEvent(new Event('popstate'))
  }
  let win = Object.assign(
    target,
    {
      visualViewport: view,
      innerHeight: 844,
      scrollY: 0,
      scrollTo: () => {},
      location: Object.assign(address, {
        replace: (to: string) => {
          address.href = new URL(to, address).href
          steps[at] = { state: null, at: address.href }
        },
      }),
      matchMedia: () => ({ matches: false }),
      // The page's own events, as its window makes them.
      CustomEvent: class extends Made {
        detail: unknown
        constructor(type: string, o?: CustomEventInit) {
          super(type, o)
          this.detail = o?.detail
        }
      },
      history: {
        get scrollRestoration() {
          return steps[at].mode ?? 'auto'
        },
        set scrollRestoration(mode: string) {
          steps[at].mode = mode
        },
        get state() {
          return steps[at].state
        },
        pushState: (state: unknown, _: string, to = address.href) => {
          steps[at].y = win.scrollY
          address.href = new URL(to, address).href
          steps.splice(++at, Infinity, {
            state,
            at: address.href,
            mode: steps[at - 1].mode,
          })
        },
        replaceState: (state: unknown, _: string, to = address.href) => {
          address.href = new URL(to, address).href
          steps[at] = { ...steps[at], state, at: address.href }
        },
        back: () => go(at - 1),
        forward: () => go(at + 1),
      },
      requestAnimationFrame: (
        fn: FrameRequestCallback,
      ) => (frames.set(++next, fn), next),
      cancelAnimationFrame: (id: number) => frames.delete(id),
      ResizeObserver: class {
        constructor(fn: () => void) {
          grew.push(fn)
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    },
  )
  Object.assign(win, { parent: framed ? new EventTarget() : win })
  Object.defineProperty(doc, 'defaultView', { value: win })
  Object.defineProperty(doc, 'activeElement', {
    get: () => focused ?? doc.body,
  })
  return {
    win,
    // The addresses Back can reach, up to the one shown, by their fragment.
    steps: () => steps.slice(0, at + 1).map((e) => new URL(e.at).hash),
    back: () => win.history.back(),
    forward: () => win.history.forward(),
    keyboard: (px: number) => {
      visible = 844 - px
      view.dispatchEvent(new Event('resize'))
      for (let fn of grew) fn()
      let due = [...frames.values()]
      frames.clear()
      for (let fn of due) fn(0)
    },
    typing: (to: Element | null) => {
      focused?.dispatchEvent(new Made('focusout', { bubbles: true }))
      focused = to
      to?.dispatchEvent(new Made('focusin', { bubbles: true }))
    },
  }
}

let bound = async (
  rows: Bundle[] = [],
  on?: (doc: Document, made: typeof Event) => void,
) => {
  let p = page()
  on?.(p.document, p.window.Event)
  let g = await held(rows)
  let drafts = typed()
  let timers: (() => void)[] = []
  let stop = bindDock(p.root, {
    graph: g,
    drafts: () => drafts,
    now: () => Date.parse(at(30)),
    timer: (fn) => timers.push(fn),
  })
  let toggle = (state: 'open' | 'closed') =>
    p.car().move(
      state == 'open' ? { type: 'open', name: 'friends' } : { type: 'close' },
    )
  let press = (selector: string) =>
    p.document.querySelector<HTMLElement>(selector)!.dispatchEvent(
      new p.window.Event('click', { bubbles: true }),
    )
  let send = (words: string) => {
    let form = p.root.querySelector<HTMLFormElement>('[data-friend-message]')!
    form.querySelector('textarea')!.value = words
    form.dispatchEvent(
      new p.window.Event('submit', { bubbles: true, cancelable: true }),
    )
  }
  let lines = () =>
    [...p.root.querySelectorAll('.Transcript_Entry')].map((e) =>
      `${e.classList.contains('Transcript_Entry-other') ? '<' : '>'} ${
        e.querySelector('.Transcript_Bubble')?.textContent
      }`
    )
  return { ...p, g, drafts, timers, stop, toggle, press, send, lines }
}

let text = (el: Element | null) => el?.textContent?.trim() ?? ''
let flush = () => new Promise((r) => setTimeout(r, 0))

test('the friends tab says who is online and how many messages wait', async () => {
  let d = await bound(said('m1', 'person-cy', ME, 'Hi Ada', 1))
  let tab = d.document.querySelector('[data-item="friends"]')!
  equal(tab.getAttribute('aria-label'), 'Friends: 1 unread, 1 active')
  equal(text(tab.querySelector('.Badge')), '1')
  equal(
    [...tab.querySelectorAll('.Sidecar_Faces .Identity_Avatar')].map(text),
    ['B'],
  )
  equal(
    [...d.root.querySelectorAll('[data-dock-friend] .SideNav_Label')].map((l) =>
      l.firstChild?.textContent
    ),
    ['bo', 'cy'],
  )
})

test('away and offline update the tab, the list and an open conversation', async () => {
  let d = await bound()
  let indicator = (where: string) => d.document.querySelector(where)
  let bo = '[data-dock-friend="person-bo"]'
  let tab = '[data-item="friends"]'
  let who = '.Dock_Head'
  let avatarTone = (where: string) =>
    indicator(`${where} .Identity_Avatar`)?.getAttribute('class')
      ?.match(/\bIdentity_Avatar-tone-\d+\b/)?.[0]
  let change = async (activity: 'away' | 'offline', name = 'bo') => {
    await d.g.mutate(friendRows(ME, [{
      ...friend('bo', { ...online, activity }),
      name,
    }]))
    await flush()
  }
  try {
    await change('away')
    equal(indicator(tab)?.getAttribute('aria-label'), 'Friends: 1 away')
    equal(
      indicator(`${bo} .Friend_Dot.Dot-caution`)?.getAttribute('aria-label'),
      'Away',
    )
    equal(indicator('[data-dock-friend="person-cy"] .Friend_Dot'), null)
    let tone = avatarTone(bo)
    equal(!!tone, true)
    equal(avatarTone(tab), tone)
    d.toggle('open')
    d.press(bo)
    equal(
      indicator(`${who} .Friend_Dot.Dot-caution`)?.getAttribute('aria-label'),
      'Away',
    )
    await change('offline', 'Bea')
    equal(indicator(`${tab} .Identity_Avatar`), null)
    equal(indicator(tab)?.getAttribute('aria-label'), 'Friends: 0 online')
    equal(
      indicator(`${who} .Friend_Dot.Dot-offline`)?.getAttribute('aria-label'),
      'Offline',
    )
    equal(avatarTone(who), tone)
    d.press('[data-dock-back]')
    equal(
      indicator(`${bo} .Friend_Dot.Dot-offline`)?.getAttribute('aria-label'),
      'Offline',
    )
  } finally {
    d.stop()
  }
})

test('a removed friend leaves the list while an open conversation stays readable', async () => {
  let d = await bound(said('m1', ME, 'person-cy', 'See you at lunch'))
  let cy = '[data-dock-friend="person-cy"]'
  try {
    d.toggle('open')
    d.press(cy)
    let [row] = friendRows(ME, [friend('cy')])
    await d.g.mutate([{ entity: row.entity, $delete: true }])
    await flush()
    equal(d.lines(), ['> See you at lunch'])
    equal(d.root.querySelector('[data-friend-message]'), null)
    d.press('[data-dock-back]')
    equal(d.root.querySelector(cy), null)
    equal(d.root.querySelector('[data-dock-asking]'), null)
  } finally {
    d.stop()
  }
})

test('a friend pressed outside the dock opens their conversation, one no longer a friend by name, to read', async () => {
  let d = await bound(said('m1', 'person-di', ME, 'Bye now', 1))
  let card = d.document.createElement('button')
  card.dataset.dockFriend = 'person-di'
  card.dataset.dockName = 'di'
  d.document.body.append(card)
  try {
    d.toggle('open')
    card.dispatchEvent(new d.window.Event('click', { bubbles: true }))
    equal(d.lines(), ['< Bye now'])
    equal(d.root.querySelector('[data-friend-message]'), null)
    await flush()
    equal(
      messagesOf(d.g.read(`${FRIEND_MESSAGES}&*`)).map((m) => m.read),
      [true],
    )
  } finally {
    d.stop()
  }
})

test('opening a friend draws the conversation in the same call, and reads theirs once the pane shows', async () => {
  let d = await bound([
    ...said('m1', 'person-cy', ME, 'Hi Ada', 1),
    ...said('m2', ME, 'person-cy', 'Hello', 2),
  ])
  d.toggle('open')
  d.press('[data-dock-friend="person-cy"]')
  equal(d.lines(), ['< Hi Ada', '> Hello'])
  equal(
    d.root.getAttribute('aria-label'),
    'cy and you',
  )
  await flush()
  equal(
    d.g.read(`${FRIEND_MESSAGES}&*`).find((r) => r.entity.eid == 'm1')
      ?.friendMessage,
    {
      from: 'person-cy',
      to: ME,
      words: 'Hi Ada',
      at: at(1),
      read: true,
      operator: false,
    },
  )
  equal(d.document.querySelector('[data-item="friends"] .Badge'), null)
  let back = d.root.querySelector('[data-dock-back]')!
  equal(back.getAttribute('data-tip'), 'All friends')
  equal(back.getAttribute('title'), null)
  d.press('[data-dock-back]')
  equal(d.lines(), [])
})

test('one press on a friend whose messages wait opens their conversation, which stays once the badge clears', async () => {
  let d = await bound(said('m1', 'person-cy', ME, 'Hi Ada', 1))
  d.toggle('open')
  let cy = '[data-dock-friend="person-cy"]'
  equal(text(d.root.querySelector(`${cy} .Badge`)), '1')
  d.press(cy)
  equal(d.lines(), ['< Hi Ada'])
  await flush()
  equal(d.lines(), ['< Hi Ada'])
  equal(d.document.querySelector('[data-item="friends"] .Badge'), null)
  d.press('[data-dock-back]')
  equal(d.root.querySelector(`${cy} .Badge`), null)
})

test('a friend’s address opens their conversation, and a stranger’s the list', async () => {
  let d = await bound(
    said('m1', ME, 'person-cy', 'Hello'),
    (doc, event) =>
      phone(doc, event, false, paneAddress('friends', 'person-cy')),
  )
  equal(d.car().state().open, 'friends')
  equal(d.lines(), ['> Hello'])
  let win = d.document.defaultView!
  win.location.hash = paneAddress('friends', 'someone-else')
  win.dispatchEvent(new Event('hashchange'))
  equal(d.lines(), [])
  equal(win.location.hash, paneAddress('friends'))
  d.stop()
})

let inviteLink = `a[aria-controls="${INVITE_PANE}"]`

test('Add a friend opens the sidecar’s invite pane', async () => {
  let d = await bound()
  d.toggle('open')
  let head = d.root.querySelector('.Dock_Head')!
  equal(text(head.querySelector('h2')), 'Friends')
  equal(
    [...head.querySelector('.Card_Actions')!.children].map((action) =>
      action.getAttribute('aria-label') || text(action)
    ),
    ['Search friends', 'Add a friend', 'Close'],
  )
  equal(
    d.root.querySelector(`.Dock_Body input, .Dock_Body ${inviteLink}`),
    null,
  )
  d.press(inviteLink)
  equal(d.car().state().open, 'invite')
})

test('switching to Invite keeps the one entry, and Back keeps the page where it was scrolled', async () => {
  let ph: ReturnType<typeof phone>
  let d = await bound([], (doc, made) => ph = phone(doc, made))
  ph!.win.scrollY = 425
  d.toggle('open')
  ph!.win.scrollY = 545
  d.press(inviteLink)
  equal(d.car().state().open, 'invite')
  equal(ph!.steps(), ['', paneAddress('invite')])
  ph!.back()
  equal([d.car().state().open, ph!.win.scrollY], [undefined, 545])
  equal(ph!.win.history.scrollRestoration, 'auto')
  d.stop()
})

test('an invite link outside Friends opens the pane and closes the phone menu', async () => {
  let menu: ReturnType<typeof phone> | undefined
  let d = await bound([], (doc, event) => {
    menu = phone(doc, event, false, '#menu')
    doc.body.insertAdjacentHTML(
      'afterbegin',
      `<a href="/manage/account/invite" aria-controls="${INVITE_PANE}">Invite a friend</a>`,
    )
  })
  d.press(inviteLink)
  equal(d.car().state().open, 'invite')
  equal(menu!.steps(), ['', paneAddress('invite')])
})

test('a plain link to the invite opens the pane without navigating', async () => {
  let d = await bound([], (doc, event) => {
    phone(doc, event)
    doc.body.insertAdjacentHTML(
      'afterbegin',
      '<a id="plain" href="https://yaks.app/manage/account/invite">Invite</a>',
    )
  })
  d.press('#plain')
  equal(d.car().state().open, 'invite')
})

test('the dashboard address for an invite opens the gift pane on arrival, and closing it replaces the address', async () => {
  let ph: ReturnType<typeof phone>
  let d = await bound(
    [],
    (doc, event) => ph = phone(doc, event, false, paneAddress('invite')),
  )
  equal(d.car().state().open, 'invite')
  d.toggle('closed')
  equal(ph!.steps(), [''])
  d.stop()
})

test('an address naming no pane opens nothing and is taken off', async () => {
  let ph: ReturnType<typeof phone>
  let d = await bound(
    [],
    (doc, event) => ph = phone(doc, event, false, paneAddress('nope')),
  )
  equal([d.car().state().open, ph!.steps()], [undefined, ['']])
  d.stop()
})

test('someone asked is listed after the friends, pending until they accept, with nothing to press', async () => {
  let d = await bound()
  await d.g.mutate(friendRows(ME, [...FRIENDS_NOW, {
    ...friend('di'),
    asking: true,
  }]))
  await flush()
  d.toggle('open')
  let di = d.root.querySelector('[data-dock-asking="person-di"]')!
  equal(text(di.querySelector('.SideNav_Note')), 'Pending until they accept')
  equal(di.localName == 'button', false)
  equal(d.root.querySelector('[data-dock-friend="person-di"]'), null)
})

test('a friend’s menu messages them, as their row does, and removes them; a refusal says why', async () => {
  let d = await bound()
  d.toggle('open')
  let row = d.root.querySelector('[data-dock-friend="person-bo"]')!
  let menu = d.root.querySelector(`#${row.getAttribute('data-context-menu')}`)!
  equal(
    [...menu.querySelectorAll('[role="menuitem"]')].map((i) => text(i)),
    ['Message', 'Remove friend'],
  )
  d.press('#friend-menu-person-bo [data-dock-friend]')
  equal(text(d.root.querySelector('.Dock_Head h2')), 'bo')
  let removed = d.g.watch('.friendRemove')
  d.press('.Dock_Head [data-friend-remove]')
  await flush()
  equal(removed.value.map((r) => r.friendRemove), [{ person: 'person-bo' }])
  equal(!!d.root.querySelector('.Dock_Friends'), true)

  let p = page()
  let g = fixture(() =>
    Promise.reject(
      new WriteRefused([], { error: 'arguments', message: 'Not a friend.' }),
    )
  )
  g.set(FRIENDS, friendRows(ME, FRIENDS_NOW))
  bindDock(p.root, { graph: g, drafts: typed })
  p.root.querySelector<HTMLElement>(
    '#friend-menu-person-cy [data-friend-remove]',
  )!
    .dispatchEvent(new p.window.Event('click', { bubbles: true }))
  await flush()
  equal(
    text(p.root.querySelector('.Dock_Body [role="alert"]')),
    'Not a friend.',
  )
})

test('a message shows as sent at once, its draft spent, and a refusal puts the words back', async () => {
  let d = await bound()
  d.toggle('open')
  d.press('[data-dock-friend="person-bo"]')
  d.send('Lunch?')
  equal(d.lines(), ['> Lunch?'])
  equal(d.root.querySelector('textarea')!.value, '')
  let p = page()
  let g = fixture(() =>
    Promise.reject(
      new WriteRefused([], { error: 'arguments', message: 'Not a friend.' }),
    )
  )
  g.set(FRIENDS, friendRows(ME, FRIENDS_NOW))
  let drafts = typed()
  bindDock(p.root, { graph: g, drafts: () => drafts })
  p.root.querySelector<HTMLElement>('[data-dock-friend="person-bo"]')!
    .dispatchEvent(new p.window.Event('click', { bubbles: true }))
  let form = p.root.querySelector<HTMLFormElement>('[data-friend-message]')!
  form.querySelector('textarea')!.value = 'Hi'
  form.dispatchEvent(
    new p.window.Event('submit', { bubbles: true, cancelable: true }),
  )
  await flush()
  equal(g.wrote[0][0].friendMessage, {
    from: ME,
    to: 'person-bo',
    words: 'Hi',
    at: (g.wrote[0][0].friendMessage as { at: string }).at,
    read: true,
    operator: false,
  })
  equal(drafts.kept.get('person-bo'), 'Hi')
  equal(
    text(p.root.querySelector('[data-friend-message] [role=alert]')),
    'Not a friend.',
  )
})

test('a message that comes while its conversation is not on screen says so quietly, then goes', async () => {
  let d = await bound()
  await d.g.mutate(said('m3', 'person-bo', ME, 'Are you there?', 29))
  let toast = d.document.querySelector('[data-dock-toast]')!
  equal(text(toast), 'bo: Are you there?')
  equal(toast.getAttribute('role'), 'status')
  d.timers.shift()!()
  equal(d.document.querySelector('[data-dock-toast]'), null)
  d.toggle('open')
  d.press('[data-dock-friend="person-bo"]')
  await d.g.mutate(said('m4', 'person-bo', ME, 'Ah, here', 30))
  equal(d.document.querySelector('[data-dock-toast]'), null)
  equal(d.lines(), ['< Are you there?', '< Ah, here'])
})

test('each friend keeps what was typed to them', async () => {
  let d = await bound()
  d.toggle('open')
  d.press('[data-dock-friend="person-bo"]')
  let field = d.root.querySelector('textarea')!
  field.value = 'for bo'
  field.dispatchEvent(new d.window.Event('input'))
  d.press('[data-dock-back]')
  d.press('[data-dock-friend="person-cy"]')
  equal(d.root.querySelector('textarea')!.value, '')
  d.press('[data-dock-back]')
  d.press('[data-dock-friend="person-bo"]')
  equal(d.root.querySelector('textarea')!.value, 'for bo')
})

test('a toast pressed in another conversation opens its own, with its own draft', async () => {
  let d = await bound()
  d.toggle('open')
  d.press('[data-dock-friend="person-bo"]')
  let field = d.root.querySelector('textarea')!
  field.value = 'for bo'
  field.dispatchEvent(new d.window.Event('input'))
  d.toggle('closed')
  await d.g.mutate(said('m5', 'person-cy', ME, 'Psst', 29))
  d.press('[data-dock-toast]')
  equal(d.lines(), ['< Psst'])
  let next = d.root.querySelector('textarea')!
  next.value = 'for cy'
  next.dispatchEvent(new d.window.Event('input'))
  equal(Object.fromEntries(d.drafts.kept), {
    'person-bo': 'for bo',
    'person-cy': 'for cy',
  })
})

test('the open pane pushes one entry naming it, Back closes it, and closing takes it back so Forward never reopens', async () => {
  let ph: ReturnType<typeof phone>
  let d = await bound(
    said('m1', ME, 'person-cy', 'Hello'),
    (doc, made) => ph = phone(doc, made),
  )
  d.toggle('open')
  equal(ph!.steps(), ['', paneAddress('friends')])
  d.press('[data-dock-friend="person-cy"]')
  equal(ph!.steps(), ['', paneAddress('friends', 'person-cy')])
  ph!.back()
  equal([d.car().state().open, ph!.steps()], [undefined, ['']])
  ph!.forward()
  equal(d.car().state().open, 'friends')
  equal(d.lines(), ['> Hello'])
  ph!.back()
  d.toggle('open')
  d.toggle('closed')
  await flush()
  equal(ph!.steps(), [''])
  // Forward reaches the page's own entry again.
  ph!.forward()
  equal([d.car().state().open, ph!.steps()], [undefined, ['', '']])
})

test('a pane kept open across a page swap leaves the next page’s address be', async () => {
  let ph: ReturnType<typeof phone>
  let d = await bound([], (doc, made) => ph = phone(doc, made))
  d.toggle('open')
  d.document.dispatchEvent(new d.window.Event(LEAVE))
  ph!.win.history.pushState(null, '', '/next')
  d.document.dispatchEvent(new d.window.Event(PAGE))
  d.press(inviteLink)
  d.toggle('closed')
  equal(ph!.steps(), ['', paneAddress('friends'), ''])
  equal(ph!.win.location.pathname, '/next')
  d.stop()
})

test("a dock framed in an app's side-car leaves history to its parent", async () => {
  let ph: ReturnType<typeof phone>
  let d = await bound([], (doc, made) => ph = phone(doc, made, true))
  d.toggle('open')
  equal([d.car().state().open, ph!.steps()], ['friends', ['']])
  d.toggle('closed')
  equal(ph!.steps(), [''])
})

test('only the open conversation focuses a field, once, even when a message arrives', async () => {
  let d = await bound()
  let focused: string[] = []
  d.root.addEventListener(
    'focusin',
    (e) => focused.push((e.target as Element).id),
  )
  try {
    d.toggle('open')
    d.press('[data-dock-friend="person-bo"]')
    await d.g.mutate(said('m1', 'person-bo', ME, 'Hi', 1))
    await flush()
    d.press('[data-dock-back]')
    equal(focused, ['dock-say'])
  } finally {
    d.stop()
  }
})

test('while the pane is open a keyboard shortens it to what shows, and the newest message stays in view', async () => {
  let ph: ReturnType<typeof phone>
  let d = await bound(
    said('m1', 'person-bo', ME, 'Hi', 1),
    (doc, made) => ph = phone(doc, made),
  )
  let page = d.root.ownerDocument.documentElement
  let height = () => page.style.getPropertyValue('--viewport-height')
  d.toggle('open')
  d.press('[data-dock-friend="person-bo"]')
  let talk = d.root.querySelector<HTMLElement>('[data-dock-said]')!
  let top = 0, tall = 600
  Object.defineProperties(talk, {
    clientHeight: { get: () => tall },
    scrollHeight: { get: () => 1000 },
    scrollTop: { get: () => top, set: (v: number) => top = v },
  })
  top = 400
  ph!.typing(d.root.querySelector('textarea'))
  tall = 300
  ph!.keyboard(300)
  equal([height(), top], ['544px', 1000])
  ph!.typing(null)
  ph!.keyboard(0)
  d.toggle('closed')
  equal(height(), '')
})

test('a page from a newer release runs its copy of the dock beside the one running, and one press still opens a friend', async () => {
  let p = page()
  let g = await held(said('m1', 'person-cy', ME, 'Hi Ada', 1))
  let docking = () => ({
    graph: g,
    drafts: typed,
    now: () => Date.parse(at(30)),
  })
  start(p.document, docking)
  start(p.document, docking)
  p.car().move({ type: 'open', name: 'friends' })
  let cy = '[data-dock-friend="person-cy"]'
  p.root.querySelector(cy)!.dispatchEvent(
    new p.window.Event('click', { bubbles: true }),
  )
  await flush()
  let lines = [...p.root.querySelectorAll('.Transcript_Bubble')].map(text)
  equal(lines, ['Hi Ada'])
  equal(p.document.querySelector('[data-item="friends"] .Badge'), null)
})
