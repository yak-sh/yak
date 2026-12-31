import { drawnRows } from '@yaks/dashboard/page-graph'
import { DRAW, type Drawing } from '@yaks/ui/navigate'
import { clock, equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { WriteRefused } from '@yaks/client'
import {
  type Asks,
  bindConnections,
  drawConnections,
} from './connections-browser.ts'
import {
  actedRow,
  type Connections,
  connectionsPage,
  pageRow,
} from './connections-page.ts'
import { graph } from '../dashboard/page-graph_fixture_test.ts'
import {
  connections,
  connectionsViewOf,
  face,
  offered,
  page,
  shown,
  SPACE,
} from './connections_fixture_test.ts'

// A window at `at`: where it is, what it went to, and its history.
let windowAt = (at: string) => {
  let location = Object.assign(new URL(at), {
    assign: (to: string) => went.push(to),
  })
  let went: string[] = []
  let events = new EventTarget()
  let history: { href: string; state: unknown }[] = [
    { href: location.href, state: null },
  ]
  let pos = 0
  let move = (to: string) => {
    let next = new URL(to, location.href)
    location.search = next.search
    location.hash = next.hash
    return next.href
  }
  let go = (by: number) => {
    if (!history[pos + by]) return
    pos += by
    move(history[pos].href)
    events.dispatchEvent(new Event('popstate'))
  }
  return {
    went,
    // The addresses Back can reach, up to the one shown, path on.
    entries: () =>
      history.slice(0, pos + 1).map(({ href }) => {
        let u = new URL(href)
        return u.search + u.hash
      }),
    win: {
      location,
      history: {
        get state() {
          return history[pos].state
        },
        pushState: (state: unknown, __: string, to: string) => {
          history.splice(++pos, history.length, { href: move(to), state })
        },
        replaceState: (state: unknown, __: string, to: string) => {
          history[pos] = { href: move(to), state }
        },
        back: () => go(-1),
        forward: () => go(1),
      },
      addEventListener: events.addEventListener.bind(events),
    } as unknown as Window,
  }
}

// The page bound to a page graph holding `c` on its line, each press
// answered by `answer`, its address `at`.
let bound = (
  {
    c = connections(),
    answer = ok,
    at = '',
    places = [],
    seeded = false,
    asks,
  }: {
    c?: Connections
    answer?: (b: Bundle[]) => Promise<Bundle[]>
    at?: string
    /** the ids of the page's places beside the view: its side, its body */
    places?: string[]
    seeded?: boolean
    asks?: Asks
  } = {},
) => {
  let root = page(connectionsViewOf(), c)
  for (let id of places) {
    let place = root.ownerDocument.createElement('nav')
    place.id = id
    root.before(place)
  }
  let dialog = root.querySelector('dialog')!
  let modal = false
  let matches = dialog.matches.bind(dialog)
  Object.defineProperty(dialog, 'open', {
    get: () => dialog.hasAttribute('open'),
  })
  Object.assign(dialog, {
    close: () => {
      modal = false
      dialog.removeAttribute('open')
    },
    showModal: () => {
      modal = true
      dialog.setAttribute('open', '')
    },
    matches: (selector: string) =>
      selector == ':modal' ? modal : matches(selector),
  })
  let g = graph(answer)
  let held = (ask: string, next: Connections) =>
    g.set(connectionsPage(SPACE, ask), [pageRow(SPACE, ask, next)])
  if (seeded) {
    let seed = root.ownerDocument.createElement('script')
    seed.setAttribute('data-page-graph', '')
    seed.textContent = drawnRows(connectionsViewOf().person, [
      pageRow(SPACE, '', c),
    ])
    root.append(seed)
  } else held('', c)
  let { win, went, entries } = windowAt(
    `https://yaks.test/manage/ada/connections${at}`,
  )
  let asked: string[] = []
  let watch = g.watch
  g.watch = ((line: string) => (asked.push(line), watch(line))) as typeof watch
  let time = clock()
  bindConnections(root, g, win, time.after, asks)
  let doc = root.ownerDocument
  let shownBody = () =>
    root.querySelector('dialog > .Modal_Body:not([hidden]) h2')?.textContent ??
      null
  let click = (link: Element) =>
    link.dispatchEvent(
      Object.assign(
        new doc.defaultView!.Event('click', {
          bubbles: true,
          cancelable: true,
        }),
        { button: 0 },
      ),
    )
  let fromFrame = (path: string) => {
    let detail: Drawing = { to: new URL(path, win.location.href) }
    doc.dispatchEvent(new doc.defaultView!.CustomEvent(DRAW, { detail }))
    return detail.draw
  }
  return {
    root,
    g,
    held,
    asked,
    went,
    win,
    entries,
    shownBody,
    click,
    fromFrame,
    time,
  }
}
// `by` pressed as a browser sends it, its form out of sight where `hidden`:
// linkedom's forms have no method and no FormData.
let send = async (root: HTMLElement, by: Element, hidden = false) => {
  let form = by.closest('form') ??
    root.ownerDocument.getElementById(by.getAttribute('form')!)!
  Object.assign(form, { method: 'post', checkVisibility: () => !hidden })
  let native = globalThis.FormData
  globalThis.FormData = class extends native {
    constructor(form?: HTMLFormElement, by?: HTMLElement | null) {
      super()
      for (let field of form?.querySelectorAll('input[name]') ?? []) {
        this.set(
          field.getAttribute('name')!,
          field.getAttribute('value') ?? '',
        )
      }
      if (by?.getAttribute('name')) {
        this.set(by.getAttribute('name')!, by.getAttribute('value')!)
      }
    }
  } as typeof FormData
  let submit = new (root.ownerDocument.defaultView!.Event)('submit', {
    bubbles: true,
    cancelable: true,
  })
  try {
    form.dispatchEvent(Object.assign(submit, { submitter: by }))
  } finally {
    globalThis.FormData = native
  }
  await new Promise((done) => setTimeout(done))
  return { form, prevented: submit.defaultPrevented }
}
let ok = (b: Bundle[]) =>
  Promise.resolve([actedRow(b[0].entity.eid, { say: 'Saved.' })])

test('a connection changed elsewhere is drawn again as its row moves', () => {
  let { root, held } = bound({
    c: connections({ list: [shown('weather', 'refused')] }),
  })
  let state = () => root.querySelector('.Card .State')?.textContent ?? null
  equal(state(), 'Needs a new API key')
  held('', connections())
  equal(state(), 'Connected')
})

test('the hash opens what the row holds at once, and asks the server for the rest', () => {
  let { asked, shownBody } = bound({ at: '#cal' })
  equal(shownBody(), 'Connect cal')
  equal(asked.length, 1)
  let b = bound({ at: '#hubspot' })
  equal(b.asked.at(-1), connectionsPage(SPACE, 'detail=hubspot'))
  equal(b.shownBody(), 'Connection details')
  let hubspot = {
    ...offered('hubspot'),
    face: { ...face('hubspot', 'HubSpot') },
  }
  b.held('detail=hubspot', connections({ open: 'hubspot', asked: hubspot }))
  equal(b.shownBody(), 'Connect HubSpot')
})

test('the catalog shows what is featured and the categories before any dialog opens', () => {
  let hubspot = offered('hubspot')
  let { root, asked, click, shownBody } = bound({
    seeded: true,
    c: connections({
      list: [],
      catalog: {
        q: '',
        featured: [hubspot.face],
        kinds: [{ name: 'crm', label: 'CRM' }],
        found: [],
        matched: 0,
      },
    }),
  })
  equal([shownBody(), asked.length], [null, 1])
  let crm = root.querySelector<HTMLAnchorElement>('#find a.Chip')!
  equal([crm.textContent, crm.getAttribute('href')!.endsWith('?q=crm')], [
    'CRM',
    true,
  ])
  let tile = root.querySelector('#find a[href$="#hubspot"]')!
  equal(tile.querySelector('button, form'), null)
  click(tile)
  equal(shownBody(), 'Connection details')
  equal(asked.at(-1), connectionsPage(SPACE, 'detail=hubspot'))
})

test('a hash naming a place on the page, as the frame’s menu does, opens nothing', () => {
  for (let at of ['#menu', '#main']) {
    let { asked, shownBody } = bound({ at, places: ['menu', 'main'] })
    equal([shownBody(), asked.length], [null, 1])
  }
})

test('an absent detail releases the page when its read comes back', () => {
  let { root, held, shownBody } = bound({ at: '#missing' })
  let dialog = root.querySelector('dialog')!
  equal(dialog.matches(':modal'), true)
  equal(shownBody(), 'Connection details')
  equal(!!dialog.querySelector('.Modal_Backdrop'), true)
  held('detail=missing', connections({ open: 'missing' }))
  equal(dialog.matches(':modal'), false)
  equal(shownBody(), null)
  equal(root.querySelector('[data-connections][inert]'), null)
})

// What `root` shows, each element's attributes in one order.
let markup = (root: Element) => {
  let copy = root.cloneNode(true) as Element
  for (let e of [copy, ...copy.querySelectorAll('*')]) {
    let at = [...e.attributes].map((a) => [a.name, a.value])
    for (let [name] of at) e.removeAttribute(name)
    for (let [name, value] of at.sort()) e.setAttribute(name, value)
  }
  return copy.innerHTML
}

// The page as drawing it whole from `c` leaves it, opened on `opened`.
let drawnOn = (c: Connections, opened: string | null) => {
  let root = page(connectionsViewOf(), c)
  let dialog = root.querySelector('dialog')!
  Object.assign(dialog, {
    showModal: () => dialog.setAttribute('open', ''),
    close: () => dialog.removeAttribute('open'),
  })
  drawConnections(root, connectionsViewOf(), c, opened)
  return markup(root)
}

test('a press shows a body already drawn, as drawing the page opened on it would, and leaves the page as it is', () => {
  let c = connections({ list: [shown('weather'), shown('maps')] })
  let { root, click } = bound({ c })
  let tile = root.querySelector('a[href$="#maps"]')!
  // What drawing the page again would take away.
  tile.setAttribute('data-stray', '')
  click(tile)
  equal(tile.hasAttribute('data-stray'), true)
  tile.removeAttribute('data-stray')
  equal(markup(root), drawnOn(c, 'maps'))
  click(root.querySelector('dialog [data-modal-close]')!)
  equal(markup(root), drawnOn(c, null))
})

test('an unavailable form leaves the page usable', () => {
  let { root, shownBody } = bound({
    at: '#new%3Amcp',
    c: connections({ on: false }),
  })
  equal(shownBody(), null)
  equal(root.querySelector('dialog[open], [data-connections][inert]'), null)
})

test('a dialog keeps its very fields when it closes and opens again, so what is typed stays', () => {
  let { root, win, shownBody, click } = bound({ at: '#weather' })
  let key = root.querySelector<HTMLInputElement>(
    '[data-connection="c-weather"] input[name=key]',
  )!
  click(root.querySelector('dialog [data-modal-close]')!)
  equal([shownBody(), win.location.hash], [null, ''])
  click(root.querySelector('a[href$="#weather"]')!)
  equal(shownBody(), 'weather')
  equal(
    root.querySelector('[data-connection="c-weather"] input[name=key]'),
    key,
  )
})

test('an approval waiting for the person is answered on its connection, at the page’s address', async () => {
  let request = { eid: 'r', say: 'Let Notes use weather?', names: 'c-weather' }
  let { root, g } = bound({
    at: '?enable=cal#weather',
    c: connections({ list: [{ ...shown('weather'), requests: [request] }] }),
  })
  let body = root.querySelector('dialog > .Modal_Body:not([hidden])')!
  equal(body.textContent!.includes(request.say), true)
  await send(root, body.querySelector('button[value=approve]')!)
  equal(g.wrote.map((b) => b.map((one) => one.connectionAct)), [[{
    space: SPACE,
    page: '/manage/ada/connections?enable=cal',
    form: { connection: 'c-weather', request: 'r', do: 'approve' },
  }]])
})

test('a sign-in that leaves in a tab of its own opens it at the press, and a refusal closes it and is said beside the button', async () => {
  let mailbox = {
    ...shown('mailbox', 'unheld'),
    face: { ...face('mailbox', 'Gmail mailbox'), broker: 'nango' },
    keyed: false,
  }
  let c = connections({ list: [mailbox] })
  let refused = () =>
    Promise.reject(
      new WriteRefused([], {
        error: 'arguments',
        message: 'The sign-in could not start.',
      } as never),
    )
  let gone = (b: Bundle[]) =>
    Promise.resolve([
      actedRow(b[0].entity.eid, { go: 'https://connect.nango.test/' }),
    ])
  // Connect pressed in the open dialog, as a browser sends it, with a tab
  // the page may open while the press allows it.
  let connect = async (answer: (b: Bundle[]) => Promise<Bundle[]>) => {
    let b = bound({ c, answer, at: '#mailbox' })
    let tab = { went: [] as string[], closed: false, opener: {} as unknown }
    Object.assign(b.win, {
      open: () => ({
        location: { assign: (to: string) => tab.went.push(to) },
        close: () => (tab.closed = true),
        set opener(to: unknown) {
          tab.opener = to
        },
      }),
    })
    let by = b.root.querySelector(
      'dialog > .Modal_Body:not([hidden]) button[name=do][value=signin]',
    )!
    equal(by.closest('form')!.getAttribute('target'), '_blank')
    let { form, prevented } = await send(b.root, by)
    let said = form.querySelector('[data-error-text]')?.textContent ?? ''
    return { tab, went: b.went, said, prevented }
  }
  let left = await connect(gone)
  equal(left.prevented, true)
  equal(left.tab, {
    went: ['https://connect.nango.test/'],
    closed: false,
    opener: null,
  })
  equal(left.went, [])
  let no = await connect(refused)
  equal([no.tab.went, no.tab.closed], [[], true])
  equal(no.said, 'The sign-in could not start.')
})

test('a refusal of a press from a menu is said where the person is looking, and stays until dismissed', async () => {
  let refused = (b: Bundle[]) =>
    Promise.reject(
      new WriteRefused(b, {
        error: 'arguments',
        message: 'Weather is still in use.',
      } as never),
    )
  let c = connections({ list: [{ ...shown('weather'), mailable: true }] })
  type Bound = ReturnType<typeof bound>
  // The menu sends a form that is out of sight in its dialog's body.
  let choose = ({ root }: Bound) =>
    send(
      root,
      root.querySelector('.Menu [role=menuitem][value=mailbox]')!,
      true,
    )
  let said = (at: ParentNode | null) =>
    at?.querySelector('[data-connections-status] [data-error-text]')
      ?.textContent ?? null
  let head = (b: Bound) => said(b.root.querySelector('[data-connections]'))
  let dialog = (b: Bound) =>
    said(b.root.querySelector('dialog > .Modal_Body:not([hidden])'))

  // From a card's menu, the dialog closed: at the page's head, kept as the
  // page is drawn again, until it is dismissed.
  let card = bound({ c, answer: refused })
  await choose(card)
  equal(head(card), 'Weather is still in use.')
  card.held('', { ...c })
  equal(head(card), 'Weather is still in use.')
  card.click(card.root.querySelector('[data-error-dismiss]')!)
  card.held('', { ...c })
  equal(head(card), '')

  // From the open dialog's ⋯: in the dialog, not behind it.
  let open = bound({ c, answer: refused, at: '#weather' })
  await choose(open)
  equal([dialog(open), head(open)], ['Weather is still in use.', ''])
  open.held('', { ...c })
  equal(dialog(open), 'Weather is still in use.')
})

test('search narrows existing cards immediately and adds catalog matches when they arrive', async () => {
  let catalog = { q: '', featured: [], kinds: [], found: [], matched: 0 }
  let c = connections({ list: [shown('weather'), shown('mail')], catalog })
  let { root, held, asked, fromFrame, time } = bound({ c })
  let field = () =>
    root.ownerDocument.querySelector<HTMLInputElement>(
      'header [role=search] [name=q]',
    )!
  let before = field()
  before.value = 'mail '
  before.dispatchEvent(
    new root.ownerDocument.defaultView!.Event('input', { bubbles: true }),
  )
  await time.advance(200)
  equal(asked.at(-1), connectionsPage(SPACE, 'q=mail'))
  equal(root.querySelector('a[href$="#weather"]'), null)
  equal(!!root.querySelector('a[href$="#mail"]'), true)
  held('q=mail', {
    ...c,
    catalog: {
      ...catalog,
      q: 'mail',
      found: [face('gmail', 'Gmail')],
      matched: 1,
    },
  })
  equal(root.querySelector('[data-found] .Card_Title')?.textContent, 'Gmail')
  equal([field() === before, field().value], [true, 'mail '])
  fromFrame('?')!()
  equal(!!root.querySelector('a[href$="#weather"]'), true)
  equal(field().value, '')
})

test('the MCP server card opens its own dialog and preserves catalog search', () => {
  let { click, root, shownBody, win } = bound({ at: '?q=crm', seeded: true })
  let dialog = root.querySelector('dialog')!
  equal(dialog.hasAttribute('open'), false)
  equal(
    root.ownerDocument.querySelector<HTMLInputElement>(
      'header [role=search] [name=q]',
    )?.value,
    'crm',
  )
  click(root.querySelector('#find a[href$="#new%3Amcp"]')!)
  equal(shownBody(), 'Add an MCP server')
  equal(dialog.querySelector('[name=url]')?.hasAttribute('required'), true)
  click(dialog.querySelector('.Modal_Body:not([hidden]) [data-modal-close]')!)
  equal([shownBody(), win.location.search], [null, '?q=crm'])
})

test('Trash follows the URL when opened, closed before the read answers, and reopened with Back', () => {
  let { win, root, held, click, asked, fromFrame } = bound({ seeded: true })
  let toggle = () => root.querySelector('[aria-controls="credential-trash"]')!
  equal(typeof fromFrame('?trash=1'), 'function')
  equal(fromFrame('/manage/ada/apps'), undefined)
  let states = () => [
    win.location.search,
    toggle().getAttribute('aria-expanded'),
    root.querySelector('#credential-trash')!.hasAttribute('hidden'),
  ]
  equal(states(), ['', 'false', true])
  click(toggle())
  equal(asked.at(-1), connectionsPage(SPACE, 'trash=1'))
  equal(states(), ['?trash=1', 'true', false])
  click(toggle())
  equal(states(), ['', 'false', true])
  win.history.back()
  equal(states(), ['?trash=1', 'true', false])
  held('trash=1', connections({ trash: [] }))
  equal(
    root.querySelector('#credential-trash')!.textContent,
    'No saved credentials in the trash.',
  )
  win.history.back()
  equal(states(), ['', 'false', true])
})

test('a card opens the dialog on one entry of its own: Back closes it, and closing takes the entry back so Forward never reopens it', () => {
  let { click, root, shownBody, win, entries } = bound({
    at: '?q=weather',
    seeded: true,
  })
  let card = () => root.querySelector('#find a[href$="#new%3Amcp"]')!
  let close = () =>
    click(
      root.querySelector(
        'dialog > .Modal_Body:not([hidden]) [data-modal-close]',
      )!,
    )
  click(card())
  equal([shownBody(), entries()], [
    'Add an MCP server',
    ['?q=weather', '?q=weather#new%3Amcp'],
  ])
  click(root.querySelector('a[href$="#weather"]')!)
  equal([shownBody(), entries()], [
    'weather',
    ['?q=weather', '?q=weather#weather'],
  ])
  close()
  equal([shownBody(), entries()], [null, ['?q=weather']])
  win.history.forward()
  equal([shownBody(), entries()], [null, ['?q=weather', '?q=weather']])
  win.history.back()
  click(card())
  win.history.back()
  equal([shownBody(), entries()], [null, ['?q=weather']])
})

test('a dialog opened by detail clears its URL and stays closed as the row moves', () => {
  let b = bound({ at: '?detail=hubspot' })
  let hubspot = { ...offered('hubspot'), face: face('hubspot', 'HubSpot') }
  let read = connections({ open: 'hubspot', asked: hubspot })
  b.held('detail=hubspot', read)
  equal(b.shownBody(), 'Connect HubSpot')
  b.click(
    b.root.querySelector(
      'dialog > .Modal_Body:not([hidden]) [data-modal-close]',
    )!,
  )
  equal(b.shownBody(), null)
  equal(b.win.location.search, '')
  b.held('detail=hubspot', { ...read, list: [] })
  equal(b.shownBody(), null)
})

test('an MCP card opens the shared dialog, where tools can be loaded and closed', () => {
  let id = 'slides'
  let c = connections({
    list: [{
      ...shown('mcp:slides', 'unheld'),
      eid: 'c-slides',
      keyed: false,
    }],
    mcp: {
      redirect: 'https://yaks.test/return',
      servers: [{
        id,
        name: 'Slides',
        url: 'https://slides.test/mcp',
        connection: 'c-slides',
        status: 'needed',
        enabled: true,
        allow: ['find'],
        everyone: true,
        trashed: false,
        apps: [],
      }],
    },
  })
  let b = bound({ c })
  let tile = b.root.querySelector('.Card[href$="#mcp%3Aslides"]')!
  equal(
    tile.querySelector('.State')?.textContent,
    'Waiting for a key or sign-in',
  )
  equal(tile.querySelector('button, form, summary, a, input'), null)
  b.click(tile)
  equal(b.shownBody(), 'Slides')
  let body = () =>
    b.root.querySelector('dialog[open] > .Modal_Body:not([hidden])')!
  let acted = (name: string) => body().querySelector(`button[value="${name}"]`)
  for (let name of ['signin', 'mcp-mine', 'mcp-off']) {
    equal(!!acted(name), true)
  }
  equal(!!body().querySelector('[role=dialog] [value=mcp-remove]'), true)
  equal(
    body().querySelector('[name=connection]')?.getAttribute('value'),
    'c-slides',
  )
  b.click(body().querySelector('a[href*="mcp=slides"]')!)
  equal(b.asked.at(-1), connectionsPage(SPACE, 'mcp=slides'))
  equal(b.shownBody(), 'Slides')
  b.held('mcp=slides', {
    ...c,
    mcp: {
      ...c.mcp!,
      tools: {
        server: id,
        list: [{ name: 'find', title: 'Find', description: '', allowed: true }],
      },
    },
  })
  equal(acted('mcp-tools')?.textContent, 'Save tools')
  equal(body().querySelector('[name=tool]')?.getAttribute('value'), 'find')
  b.click(body().querySelector('[data-modal-close]')!)
  equal([b.shownBody(), b.win.location.search], [null, ''])
})

test('closing a dialog takes back the entry its card pushed, so Back never reopens it', () => {
  let { click, root, shownBody, win } = bound({ at: '?q=crm', seeded: true })
  click(root.querySelector('#find a[href$="#new%3Amcp"]')!)
  equal(shownBody(), 'Add an MCP server')
  click(
    root.querySelector(
      'dialog > .Modal_Body:not([hidden]) [data-modal-close]',
    )!,
  )
  equal([shownBody(), win.location.search, win.location.hash], [
    null,
    '?q=crm',
    '',
  ])
  win.history.back()
  equal(shownBody(), null)
})

test('a recovery key made in the browser is shown there, and only its public half is sent', async () => {
  let turn = () => new Promise((done) => setTimeout(done))
  let recovery = { recipients: [] as string[] }
  let signed: object[] = []
  let b = bound({
    c: connections({ recovery }),
    at: '#recovery%3Akeys',
    asks: {
      recoveryKey: () =>
        Promise.resolve({ identity: 'AGE-SECRET', recipient: 'age1public' }),
      passkey: (
        options,
      ) => (signed.push(options), Promise.resolve({ id: 'k' })),
    },
    answer: ([w]) => {
      let { form } = w.connectionAct as { form: Record<string, string> }
      return Promise.resolve([
        actedRow(
          w.entity.eid,
          form.do == 'recovery-ask'
            ? { passkey: { options: { challenge: 'c' }, held: 'sealed' } }
            : { say: 'Recovery key saved.' },
        ),
      ])
    },
  })
  equal(b.shownBody(), 'Recovery keys')
  b.click(b.root.querySelector('[data-recovery-make]')!)
  await turn()
  let made = () => b.root.querySelector<HTMLElement>('[data-recovery-made]')
  equal(made()?.querySelector('.Copy_Text')?.textContent, 'AGE-SECRET')
  // It stays while the page is drawn again: it is shown only the once.
  b.held('', connections({ recovery, list: [] }))
  equal(made()?.querySelector('.Copy_Text')?.textContent, 'AGE-SECRET')

  // As a browser would send it: linkedom's forms have no method or FormData.
  let form = Object.assign(made()!, { method: 'post' })
  let native = globalThis.FormData
  globalThis.FormData = class extends native {
    constructor(form?: HTMLFormElement) {
      super()
      for (let f of form?.querySelectorAll('input[name]') ?? []) {
        this.set(f.getAttribute('name')!, f.getAttribute('value')!)
      }
    }
  } as typeof FormData
  try {
    form.dispatchEvent(
      new (b.root.ownerDocument.defaultView!.Event)('submit', {
        bubbles: true,
        cancelable: true,
      }),
    )
  } finally {
    globalThis.FormData = native
  }
  await turn()
  let sent = (b.g.wrote as Bundle[][]).map(([w]) =>
    (w.connectionAct as { form: object }).form
  )
  equal(sent, [
    { do: 'recovery-ask', add: 'age1public' },
    { do: 'recovery-change', held: 'sealed', passkey: '{"id":"k"}' },
  ])
  equal(signed, [{ challenge: 'c' }])
  equal(JSON.stringify(b.g.wrote).includes('AGE-SECRET'), false)
  equal(made(), null)
  equal(
    b.root.querySelector('form[data-recovery] [data-said]')?.textContent,
    'Recovery key saved.',
  )
})
