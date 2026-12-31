import { equal, test } from '@yaks/testing'
import {
  askOf,
  bindingProgress,
  connectionsPage,
  inspected,
  type McpServer,
  pageAsked,
} from './connections-page.ts'
import { holds } from './connections-view.ts'
import {
  connections,
  connectionsViewOf,
  face,
  offered,
  page,
  shown,
  SPACE,
} from './connections_fixture_test.ts'

// What the dialog shows of `page`: its key, and the body's heading.
let dialog = (root: HTMLElement) => {
  let d = root.querySelector('dialog')!
  let body = [...d.children].find((b) => b.matches('.Modal_Body:not([hidden])'))
  return {
    open: d.hasAttribute('open'),
    key: d.getAttribute('data-modal-key'),
    title: body?.querySelector('h2')?.textContent ?? null,
    said: body?.querySelector('[role=status]')?.textContent ?? null,
  }
}

test('the dialog shows what the page was opened on, keeping every other body hidden in it', () => {
  let shut = page()
  equal(dialog(shut), { open: false, key: null, title: null, said: null })
  equal(shut.querySelectorAll('dialog .Modal_Body[hidden]').length, 3)
  equal(
    dialog(page(undefined, connections({ open: 'c-weather' }))).title,
    'weather',
  )
  equal(
    dialog(page(undefined, connections({ open: 'cal' }))).title,
    'Connect cal',
  )
})

test('a listing’s name opens the service standing in for it', () => {
  let standIns = { 'google-cal': 'cal' }
  let offer = page(undefined, connections({ standIns, open: 'google-cal' }))
  equal(dialog(offer).title, 'Connect cal')
  let held = page(
    undefined,
    connections({
      standIns,
      open: 'google-cal',
      list: [shown('cal', 'held')],
    }),
  )
  equal(dialog(held).title, 'cal')
})

test('a missing detail is reported beside the list on the server’s first paint', () => {
  let missing = page(undefined, connections({ open: 'nope' }))
  equal(dialog(missing).open, false)
  equal(
    missing.querySelector('[data-connections] [role=alert]:not(:empty)')
      ?.textContent,
    'The requested connection is unavailable. Choose a connection below.',
  )
})

test('a pending connection opens its own detail when the catalog also describes its service', () => {
  let read = page(
    undefined,
    connections({
      open: 'weather',
      list: [{ ...shown('weather', 'unheld'), keyed: false }],
      asked: { ...offered('weather'), available: false },
    }),
  )
  equal(dialog(read).title, 'weather')
  equal(
    read.querySelector('dialog[open] button[value=signin]')?.textContent,
    'Connect',
  )
  equal(
    read.querySelectorAll('dialog .Modal_Body[data-modal-key=weather]').length,
    1,
  )
})

test('the page knows which connection details it has to ask for', () => {
  let c = connections()
  equal([holds(c, 'weather'), holds(c, 'c-weather'), holds(c, 'cal')], [
    true,
    true,
    true,
  ])
  equal(holds(c, 'hubspot'), false)
})

test('a line names its space and what the address asks, read back whatever they hold', () => {
  let asks = [
    '',
    askOf(new URLSearchParams('?q=crm&detail=a%22b&trash=1&other=x')),
    'q=a&b=c\\d',
  ]
  for (let ask of asks) {
    equal(pageAsked(connectionsPage(SPACE, ask)), { space: SPACE, ask })
  }
  equal(asks[1], 'q=crm&detail=a%22b&trash=1')
  equal(pageAsked('.operatorSettings.space=x'), undefined)
})

test('a free space at its connections is offered the Plus plan at checkout, and none below', () => {
  let offer = (held: number, tier: 'plus' | null = null) => {
    let card = page(undefined, connections({ plan: { tier, held } }))
      .querySelector('.Bill')
    let go = card?.querySelector<HTMLElement>('.Bill_Go')
    return card && [card.textContent, go?.dataset.door, go?.dataset.plan]
  }
  equal([offer(2), offer(4, 'plus')], [null, null])
  let [said, door, plan] = offer(4)!
  equal([door, plan], ['checkout', 'plus'])
  equal(
    said?.startsWith('ada is on the free plan, which is 3 connections'),
    true,
  )
  equal(said?.includes('adds $100 of building credit'), true)
})

test('an inspected page shows each MCP server by its origin, and no text on it holds a path or query', () => {
  let url = 'https://mcp.notes.test/k%20ey/mcp?key=s3cr3t'
  let server: McpServer = {
    id: 'm',
    name: 'Notes',
    url,
    enabled: true,
    trashed: false,
    everyone: false,
    status: 'broken',
    apps: [],
  }
  let c = inspected(connections({
    list: [{
      ...shown('weather'),
      failed: `401 from ${url}, ${decodeURI(url)}, /k%20ey/mcp?key=s3cr3t`,
    }],
    mcp: {
      servers: [server, {
        ...server,
        id: 'n',
        url: '/local/mcp?t=s3cr3t',
        machine: 'box',
      }],
    },
  }))
  equal(c.mcp!.servers.map((s) => s.url), ['https://mcp.notes.test', '/…'])
  equal(
    c.list[0].failed,
    '401 from https://mcp.notes.test, https://mcp.notes.test, /…',
  )
  equal(JSON.stringify(c).includes('s3cr3t'), false)
  equal(inspected(connections()), connections())
})

// What the card `title`'s menu offers: each item's words, and where it goes
// or the form and `do` it sends.
let offers = (root: HTMLElement, title: string) => {
  let doc = root.ownerDocument
  let card = [...root.querySelectorAll('.Cards .Card')]
    .find((c) => c.querySelector('h2')?.textContent == title)!
  let menu = doc.getElementById(card.getAttribute('data-context-menu')!)!
  return [...menu.querySelectorAll('[role=menuitem]')].map((item) => {
    let form = doc.getElementById(item.getAttribute('form') ?? '')
    return `${item.textContent}: ${
      item.getAttribute('href') ??
        `${form?.tagName.toLowerCase()} ${item.getAttribute('value')}`
    }`
  })
}

let notes: McpServer = {
  id: 'm',
  name: 'Notes',
  url: 'https://mcp.notes.test',
  enabled: true,
  trashed: false,
  everyone: false,
  status: 'connected',
  apps: [],
}

test('search narrows existing connections and still opens the matching account by its own link', () => {
  let c = connections({
    list: [
      shown('weather'),
      { ...shown('mail'), eid: 'work', account: 'ada@office.test' },
      { ...shown('mail'), eid: 'home', account: 'ada@home.test' },
    ],
    mcp: { servers: [notes] },
  })
  let results = (ask: string) =>
    [...page(connectionsViewOf(ask), c).querySelectorAll('a.Card-button')]
      .map((card) => card.getAttribute('href')!.split('#')[1])
      .filter((id) => !id.startsWith('new%3A'))
  equal(results('q=OFFICE+mail'), ['work'])
  equal(results('q=notes'), ['mcp%3Am'])
  equal(results(''), ['weather', 'work', 'home', 'mcp%3Am'])
})

test('each card’s menu offers what can be done with its item, a press sending the form its dialog’s button does', () => {
  let root = page(
    undefined,
    connections({
      list: [shown('weather'), { ...shown('cal', 'refused'), keyed: false }],
      mcp: {
        servers: [notes, { ...notes, id: 't', name: 'Old', trashed: true }],
      },
    }),
  )
  equal(offers(root, 'weather'), [
    'Open: /manage/ada/connections#weather',
  ])
  equal(offers(root, 'cal'), [
    'Open: /manage/ada/connections#cal',
    'Reconnect: form reconnect',
  ])
  equal(offers(root, 'Notes'), [
    'Open: /manage/ada/connections#mcp%3Am',
    'Turn off: form mcp-off',
    'Share with everyone: form mcp-everyone',
  ])
  equal(offers(root, 'Old'), [
    'Open: /manage/ada/connections#mcp%3At',
    'Restore: form mcp-restore',
  ])
  let sends = (at: string) => [
    ...new Set(
      [...root.querySelectorAll(`${at} [value=mcp-off]`)]
        .map((b) => b.getAttribute('form')),
    ),
  ]
  equal(sends('dialog'), sends('.Menu[role=menu]'))
})

test('a connected account names the additional permission on its card and in its reconnect dialog', () => {
  let calendar = shown('Calendar')
  calendar.keyed = false
  calendar.face.scopeLabels = {
    tasks: 'Manage your tasks',
  }
  calendar.lacking = ['tasks']
  let state = connections({ list: [calendar], open: calendar.integration })
  let root = page(undefined, state)
  let hint = 'Reconnect so apps can manage your tasks.'
  for (let selector of ['.Cards .Card', 'dialog > .Modal_Body:not([hidden])']) {
    equal(root.querySelector(selector)?.textContent?.includes(hint), true)
  }
  calendar.lacking = []
  equal(page(undefined, state).textContent?.includes(hint), false)
})

test('an inspected page’s card menus only open their items', () => {
  let view = { ...connectionsViewOf(), inspection: '/inspect/ada' }
  equal(offers(page(view), 'weather'), [
    'Open: /inspect/ada?detail=weather',
  ])
})

test('every connection card says which account it is, who shares it, and which is the space’s mailbox', () => {
  let gmail = (eid: string, over: Partial<ReturnType<typeof shown>>) => ({
    ...shown('gmail'),
    eid,
    keyed: false,
    ...over,
  })
  let using = (app: string, title: string) => ({
    app,
    title,
    slug: app,
    binding: 'KEY',
    direct: false,
    anyone: false,
    each: false,
    calls: 0,
    cap: null,
    lends: null,
    borrower: null,
  })
  let root = page(
    {
      ...connectionsViewOf(),
      space: { eid: SPACE, slug: 'ridge', title: 'Ridge' },
    },
    connections({
      list: [
        gmail('box', {
          held: false,
          standing: { state: 'unconnected', reason: '' },
          mailbox: { address: 'menno@ridge.test', ready: false, app: 'Home' },
        }),
        gmail('office', {
          account: 'office@ridge.test',
          mailbox: { address: 'office@ridge.test', ready: true, app: 'Home' },
        }),
        gmail('mine', { own: true, account: 'ada@mail.test', mailable: false }),
        gmail('old', { mailable: false }),
        {
          ...shown('weather'),
          apps: [using('hub', 'Ridge • Ministry Hub')],
        },
      ],
      borrowed: [{
        eid: 'lent',
        integration: 'maps',
        face: face('maps'),
        keyed: true,
        hosts: [],
        lender: 'Hillside',
        app: using('rota', 'Rota'),
      }],
    }),
  )
  let card = (eid: string) =>
    [...root.querySelectorAll('.Card-button')].find((c) =>
      c.getAttribute('href')?.endsWith(encodeURIComponent(eid))
    )!
  let lines = (eid: string) =>
    [...card(eid).querySelectorAll('.Card_Sub')].map((p) => p.textContent)
  equal(lines('box'), [
    'Waiting for menno@ridge.test',
    'Chosen as Ridge’s mailbox. Connect it so the Operator and apps can send and receive email as menno@ridge.test.',
  ])
  equal(lines('office')[0], 'office@ridge.test')
  equal(
    lines('office')[1],
    'Ridge’s mailbox: the Operator and apps send and receive email as this address.',
  )
  equal(lines('mine')[0], 'ada@mail.test')
  equal(lines('old')[0], 'Sign in again to show which account')
  equal(lines('weather'), ['For Ridge • Ministry Hub'])
  equal(lines('lent'), ['Shared by Hillside', 'For Rota'])
})

test('a card says Connected only once a call through it worked, and the service’s reason where it refused', () => {
  let stands = (
    eid: string,
    standing: ReturnType<typeof shown>['standing'],
  ) => ({ ...shown(eid), standing })
  let list = [
    stands('worked', { state: 'connected', reason: '' }),
    stands('fresh', { state: 'connecting', reason: '' }),
    stands('kept', { state: 'untried', reason: '' }),
    stands('turned', { state: 'unconnected', reason: 'Invalid token.' }),
    shown('asked', 'unheld'),
  ]
  let root = page(undefined, connections({ list, open: 'c-turned' }))
  let state = (name: string) =>
    [...root.querySelectorAll('.Card-button')].find((c) =>
      c.getAttribute('href')?.endsWith(name)
    )?.querySelector('.State')?.textContent
  equal(list.map((one) => state(one.integration)), [
    'Connected',
    'Connecting…',
    'Saved',
    'Not Connected',
    'Not Connected',
  ])
  equal(
    root.querySelector(
      'dialog > .Modal_Body:not([hidden]) [role=alert]:not(:empty)',
    )
      ?.textContent,
    'turned said: Invalid token.',
  )
})

test('a missing section is distinguished from an empty one while connection updates are retried', () => {
  let root = page(
    undefined,
    connections({
      unavailable: ['saved credentials in the trash', 'MCP servers'],
      updates: [
        bindingProgress('Notes', {
          count: 1,
          next: new Date(100).toISOString(),
        }),
      ],
    }),
  )
  let messages = root.querySelector('[data-connections]')!.textContent!
  equal(messages.includes('No saved credentials in the trash'), false)
  equal(messages.includes('couldn’t load MCP servers'), true)
  equal(messages.includes('Your connection settings are saved.'), true)
  equal(
    messages.includes(
      'Notes hasn’t received the update yet. We’ll try again automatically.',
    ),
    true,
  )
  equal(messages.includes('weather'), true)
})

test('a custom credential is named throughout its paste box', async () => {
  let { faceOf } = await import('./connections-rows.ts')
  let { accessOf } = await import('./why.ts')
  let i = {
    name: 'webhook',
    title: 'Webhook signing secret',
    hosts: [],
    secret_label: 'Signing secret',
    instructions: 'Find the signing secret.',
  }
  let face = await faceOf(i.name, i, i.instructions)
  let c = shown('webhook', 'unheld')
  let root = page(
    undefined,
    connections({
      open: 'webhook',
      list: [{ ...c, face, access: accessOf(i, []) }],
    }),
  )
  let text = root.textContent ?? ''
  equal(text.includes('Add the signing secret'), true)
  equal(text.includes('Find the signing secret.'), true)
  equal(accessOf(i, []), ['A signing secret'])
  equal(text.includes('Copy an API key from your'), false)
  equal(
    root.querySelector('label[for*="key"]')?.textContent?.toLowerCase()
      .includes('signing secret'),
    true,
  )
})

test('a limited connection says so in a sentence, with no address and nothing to edit', () => {
  let said = (calls: string[]) => {
    let root = page(
      undefined,
      connections({ open: 'weather', list: [{ ...shown('weather'), calls }] }),
    )
    let body = root.querySelector('dialog > .Modal_Body:not([hidden])')!
    equal(body.querySelector('code, textarea'), null)
    equal(body.textContent!.includes('api.weather.test'), false)
    return [...body.querySelectorAll('.Pairs_Row')]
      .find((r) => r.querySelector('.Pairs_Key')?.textContent == 'Limited')
      ?.querySelector('.Pairs_Value')?.textContent
  }
  let read = 'GET https://api.weather.test/days/{day}'
  equal(
    said([read]),
    'It can only read from weather, and only part of what is there.',
  )
  equal(
    said([read, 'POST https://api.weather.test/alerts']),
    'It can only do part of what weather allows.',
  )
})

test('a key an app keeps for itself is on no card', () => {
  let app = {
    app: 'w',
    title: 'Wedding',
    slug: 'wedding',
    binding: 'RSVP_SESSION_KEY',
    direct: true,
    anyone: false,
    each: false,
    calls: 0,
    cap: null,
    lends: null,
    borrower: null,
  }
  let key = shown('RSVP_SESSION_KEY')
  let own = {
    ...key,
    face: { ...key.face, theirs: true },
    hosts: [],
    apps: [app],
  }
  equal(
    page(undefined, connections({ list: [own] })).textContent!
      .includes('RSVP_SESSION_KEY'),
    false,
  )
})

test('a service reached only through its own server offers that sign-in alone', () => {
  let one = offered('cards')
  let face = { ...one.face, mcp: 'https://cards.test/mcp' }
  let root = page(
    undefined,
    connections({
      list: [],
      built: [{ ...one, keyed: false, face }],
      open: 'cards',
    }),
  )
  let acts = [...root.querySelectorAll('dialog[open] button[name=do]')]
  equal(acts.map((b) => b.getAttribute('value')), ['mcp-add'])
})

test('a built service’s catalog link opens its saved connection by name, with its access and disconnect controls', () => {
  let service = offered('x-ads')
  let face = {
    ...service.face,
    title: 'X Ads',
    tagline: 'Ads drafted and measured',
    mcp: 'https://ads-api.x.com/mcp',
    logo: '<svg xmlns="http://www.w3.org/2000/svg"/>',
  }
  let root = page(
    undefined,
    connections({
      open: 'x-ads',
      built: [{ ...service, keyed: false, face }],
      mcp: {
        servers: [notes, {
          ...notes,
          id: 'ads',
          name: 'Old name',
          url: face.mcp,
          service: face,
        }],
      },
    }),
  )
  let group = (name: string) =>
    [...root.querySelectorAll('.Group')]
      .find((g) => g.textContent == name)?.nextElementSibling
  let ads = group('Connected')?.querySelector('a[href$="mcp%3Aads"]')
  equal(ads?.querySelector('h2')?.textContent, 'X Ads')
  equal(ads?.querySelector('.Card_Sub')?.textContent, face.tagline)
  equal(!!ads?.querySelector('img.Card_Mark'), true)
  equal(group('MCP servers')?.querySelectorAll('.Card').length, 1)
  equal(dialog(root), {
    open: true,
    key: 'mcp:ads',
    title: 'X Ads',
    said: '',
  })
  let body = root.querySelector('dialog > .Modal_Body:not([hidden])')!
  equal(body.querySelector('.State')?.textContent, 'Connected')
  equal(
    body.querySelector('[value=mcp-everyone]')?.textContent,
    'Share with everyone',
  )
  equal(
    [...body.querySelectorAll('[role=menuitem]')].at(-1)?.textContent,
    'Disconnect…',
  )
  equal(body.querySelector('[value=mcp-add], [value=signin]'), null)
  equal(group('Available connections'), undefined)
})

test('a request nobody gave a reason for says so and links to the Operator, and unknown access has no row', () => {
  let one = { ...shown('weather', 'unheld'), keyed: false }
  let app = {
    app: 'n',
    title: 'Notes',
    slug: 'notes',
    binding: 'WEATHER',
    direct: false,
    anyone: false,
    each: false,
    calls: 0,
    cap: null,
    lends: null,
    borrower: null,
  }
  let body = (why?: { does: string }) =>
    page(
      undefined,
      connections({
        open: 'c-weather',
        list: [{ ...one, apps: [{ ...app, ...why ? { why } : {} }] }],
      }),
    ).querySelector('[data-connection=c-weather]')!
  let bare = body()
  equal(bare.textContent!.includes('The agent did not say why.'), true)
  equal(
    bare.querySelector('a[href*="say="]')?.getAttribute('href')?.endsWith(
      `/operator?say=${encodeURIComponent('Why does Notes need weather?')}`,
    ),
    true,
  )
  equal(bare.textContent!.includes('What it can do'), false)
  let told = body({ does: 'Shows the forecast.' }).textContent!
  equal(told.includes('What forShows the forecast.'), true)
  equal(told.includes('did not say why'), false)
})
