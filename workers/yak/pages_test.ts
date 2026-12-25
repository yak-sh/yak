import { test } from '@yaks/testing'
import { pageRow } from '@yaks/connections/connections-page'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { parseHTML } from 'linkedom'
import { fieldsOf, KEY, keyed, seeds } from '@yaks/connections'
import { type DeskPage, lost, spaceBinned, spaceIndex } from './pages.ts'
import {
  askAllow,
  askCode,
  askConnect,
  askEmail,
  askLink,
} from './signin-pages.ts'
import { codeText } from '@yaks/identity/signin'
import { desk } from './desk-pages.ts'
import type {
  Borrowed,
  Connections,
  Shown,
  Using,
} from '@yaks/connections/connections-page'
import { drawn as theirs } from '@yaks/connections/theirs'
import { STARTER } from '@yaks/platform/plans'

let env = { APEX: 'yaks.fyi' }
// A service as a page draws it, bare but for its name.
let named = (title: string) => ({
  name: title.toLowerCase(),
  title,
  tagline: '',
  site: '',
  logo: '',
  image: '',
  instructions: '',
  theirs: false,
  fields: [KEY],
})
// Whether a connection holds a credential, and how it stands, as a page reads
// them of its secret and marks: holding one its service took, holding none,
// or holding one its service refused.
type Held = 'held' | 'unheld' | 'refused'
let stands = (held: Held): Pick<Shown, 'held' | 'standing'> => ({
  held: held != 'unheld',
  standing: {
    state: held == 'held' ? 'connected' : 'unconnected',
    reason: held == 'refused' ? 'Token revoked.' : '',
  },
})
let CAL = {
  name: 'cal',
  title: 'Cal',
  tagline: 'Your calendar.',
  site: 'https://cal.test/',
  logo: '<svg xmlns="http://www.w3.org/2000/svg"/>',
  image: '',
  instructions: '',
  theirs: false,
  fields: [KEY],
}
// What a card says of its service: its logo as an image, never as markup,
// its line, and its site linked by its host.
let faced = (card: Element) => ({
  logo: card.querySelector('img.Card_Mark')?.getAttribute('src'),
  line: card.querySelector('.Card_Sub')?.textContent,
  site: card.querySelector('.Card_Sub a')?.getAttribute('href'),
})
let drawn = {
  logo: `data:image/svg+xml,${encodeURIComponent(CAL.logo)}`,
  line: 'Your calendar. cal.test',
  site: 'https://cal.test/',
}
// How a card says to get its service's key: whether it stands open, and what
// it says.
let how = (card: Element) => {
  let fold = [...card.querySelectorAll('details.More')].find((d) =>
    d.querySelector('summary')?.textContent?.startsWith('How to get')
  )
  return fold && {
    open: fold.hasAttribute('open'),
    says: fold.querySelector('.More_Body')!.innerHTML,
  }
}
let page: DeskPage = { space: 'ada', apps: [] }

let staged = async (response: Response, contains: string[]) => {
  let html = await response.text()
  assertEquals(html.includes('https://yaks.app'), false)
  assertStringIncludes(html, 'yaks.app')
  for (let text of contains) assertStringIncludes(html, text)
}

test('pages: staging sign-in and error pages link to their own apex', async () => {
  for (
    let response of [
      lost(env),
      askEmail({}, env),
      askEmail({ texts: true }, env),
      askCode({ address: 'ada@example.test' }, env),
      askCode({ address: '+12695550142' }, env),
      spaceBinned({ slug: 'ada', title: 'Ada', goes: 'January 23, 2027' }, env),
    ]
  ) {
    await staged(response, [
      'https://yaks.fyi/pages.css',
      'https://yaks.fyi/',
    ])
  }
})

// What a sign-in card reads, start to end, and the picture it shows; what
// it hides until a script shows it (a passkey's button) is not read.
let reads = async (response: Response) => {
  let { document } = parseHTML(await response.text())
  let main = document.querySelector('main')!
  return {
    says: [...main.querySelectorAll('h1, p')]
      .filter((p) => !p.closest('[hidden]'))
      .map((p) => p.textContent),
    picture: main.querySelector('img.Pictured_Image')?.getAttribute('src'),
  }
}

test('pages: a stranger signing in for a copy reads which app it is of', async () => {
  let copy = { title: 'Recipe box', image: 'https://yaks.fyi/r.png' }
  assertEquals(
    await reads(askEmail({ copy: { ...copy, free: true } }, env)),
    {
      says: [
        'Your own copy of Recipe box',
        'Free, at your own address, with your own data.',
        `Enter your email to get a sign-in code. Once you're in, your copy is one press away. Signing up is free, with $${STARTER} of building credit.`,
      ],
      picture: copy.image,
    },
  )
  assertEquals(
    (await reads(
      askEmail({ copy: { ...copy, free: true, pressed: true } }, env),
    ))
      .says[2],
    `Enter your email to get a sign-in code. The code is the last step to your copy. Signing up is free, with $${STARTER} of building credit.`,
  )
  let sold = await reads(
    askEmail({ copy: { title: 'Recipe box', free: false } }, env),
  )
  assertEquals(sold.picture, undefined)
  assertEquals((await reads(askEmail({}, env))).says.slice(0, 2), [
    'Build, host and share web apps',
    'Sign in or sign up',
  ])
})

test('pages: staging space management and connector forms keep their host', async () => {
  for (let view of ['apps', 'settings', 'agents', 'selling'] as const) {
    await staged(desk({ ...page, view }, env), ['ada.yaks.fyi'])
  }
  await staged(desk({ ...page, view: 'account' }, env), [
    'https://yaks.fyi/help',
  ])
  await staged(
    spaceIndex({
      space: 'ada',
      title: 'Ada',
      apps: [],
      role: null,
      person: false,
      signIn: 'https://yaks.fyi/login',
    }, env),
    ['https://yaks.fyi/login'],
  )
  await staged(
    desk({ ...page, view: 'agents' }, env),
    [
      'https://yaks.fyi/mcp',
      'https://yaks.fyi/mcp?auth=required',
      'https://yaks.fyi/oauth/authorize',
      'https://yaks.fyi/oauth/token',
      'https://yaks.fyi/oauth/register',
      'https://yaks.fyi/yaks-app.png',
      'Connect another agent',
    ],
  )
})

test('pages: only production offers its repository marketplace shortcut', async () => {
  for (let host of [{}, env]) {
    let html = await desk({ ...page, view: 'agents' }, host).text()
    assertEquals(
      html.includes('Add plugin marketplace'),
      host == env ? false : true,
    )
    assertEquals(html.includes('yak-sh/yak'), host == env ? false : true)
  }
})

test('connections: the space’s ask of each person offers nothing to connect, and a person’s own is theirs to remove', async () => {
  let drawn = async (own: boolean) =>
    await desk({
      ...page,
      view: 'connections',
      drawn: [pageRow('space', '', {
        on: true,
        borrowed: [],
        list: [{
          eid: 'c',
          integration: 'Weather',
          face: named('Weather'),
          own,
          each: true,
          ...stands('unheld'),
          account: '',
          title: '',
          lacking: [],
          access: [],
          keyed: true,
          hosts: [],
          about: null,
          listed: false,
          scopes: [],
          available: [],
          binding: 'WEATHER',
          apps: [{
            app: 'n',
            title: 'Notes',
            slug: 'notes',
            binding: 'WEATHER',
            direct: false,
            anyone: false,
            each: false,
            calls: 3,
            cap: 10,
            lends: null,
            borrower: null,
          }],
          saving: '',
          instructions: '',
          failed: '',
          mailbox: null,
          mailable: false,
        }],
        services: [],
        built: [],
        open: 'c',
      })],
    }, env).text()
  // Only the connection's own card, opened on it, not the page's box for a
  // new key.
  let card = async (own: boolean) =>
    parseHTML(await drawn(own)).document
      .querySelector('[data-connection="c"]')!
  let ask = await card(false)
  assertStringIncludes(
    ask.textContent!,
    'Each person who uses Notes connects their own',
  )
  assertEquals(ask.querySelector('[name="key"]'), null)
  assertEquals(ask.querySelector('[value="disconnect"]'), null)
  let own = await card(true)
  assert(own.querySelector('[name="key"]'))
  assertEquals(pressed(own, 'disconnect'), 'Remove')
  assertEquals(own.textContent!.includes('env.WEATHER'), false)
  assertEquals(own.textContent!.includes('calls this month'), false)
  assertEquals(own.querySelector('button[value="open"]'), null)
})

test('connections: first a grid of cards, theirs on their own space and then the space’s, each opening the rest behind its button', async () => {
  let shown = (integration: string, own = false, held: Held = 'held') => ({
    eid: integration,
    integration,
    face: named(integration),
    own,
    each: false,
    ...stands(held),
    account: '',
    title: '',
    lacking: [],
    access: [],
    keyed: true,
    hosts: [],
    about: null,
    listed: false,
    scopes: [],
    available: [],
    binding: integration.toUpperCase(),
    apps: held == 'unheld' ? [used()] : [],
    saving: '',
    instructions: '',
    failed: '',
    mailbox: null,
    mailable: false,
  })
  let drawn = (enable?: string[], own = true, open?: string) =>
    desk({
      ...page,
      view: 'connections',
      drawn: [pageRow('space', '', {
        on: true,
        borrowed: [],
        list: [
          ...own ? [shown('Mail', true)] : [],
          shown('Weather'),
          // One that stopped working leads its group.
          shown('Fax', false, 'refused'),
          shown('Maps', false, 'unheld'),
          // Begun on this page and not finished: nobody's ask.
          { ...shown('Discord', false, 'unheld'), apps: [] },
        ],
        services: [],
        built: [{ name: 'openrouter', keyed: true, face: named('OpenRouter') }],
        enable,
        open,
      })],
    }, env).text()
  let { document } = parseHTML(await drawn())
  let imports = JSON.parse(
    document.querySelector('script[type=importmap]')!.textContent!,
  ).imports
  assertEquals(
    new URL(imports['@yaks/client/uploads']).pathname,
    '/_uploads.js',
  )
  let groups = [...document.querySelectorAll('.Group')]
  assertEquals(groups.map((g) => g.textContent), [
    'Requested by agents',
    'Finish connecting',
    'Yours',
    'Connected for ada.yaks.fyi',
    'Available connections',
    'Other connections',
  ])
  // Each group's cards, and the one link each card's button follows.
  let under = (g: Element) =>
    [...g.nextElementSibling!.querySelectorAll('.Card')].map((c) => [
      c.querySelector('h2')?.textContent,
      c.getAttribute('href'),
    ])
  assertEquals(under(groups[0]), [
    ['Maps', '/manage/ada/connections#Maps'],
  ])
  assertEquals(under(groups[1]), [
    ['Discord', '/manage/ada/connections#Discord'],
  ])
  assertEquals(under(groups[2]), [
    ['Mail', '/manage/ada/connections#Mail'],
  ])
  assertEquals(under(groups[3]), [
    ['Fax', '/manage/ada/connections#Fax'],
    ['Weather', '/manage/ada/connections#Weather'],
  ])
  assertEquals(document.querySelector('[data-found] .Card'), null)
  // A card whose service has no logo leads with the neutral mark.
  for (let card of document.querySelectorAll('.Card-button')) {
    assert(card.querySelector('.Card_Head .Card_Mark.Logo_Mark-none'))
  }
  // Adding a connection starts with search, and the page opens no key fields
  // until a connection or the custom option is selected.
  assertEquals(
    [...document.querySelectorAll('input[type="password"]')]
      .filter((input) => !input.closest('[hidden]'))
      .map((i) => i.closest('details')?.querySelector('summary')?.textContent),
    [],
  )
  // Elsewhere the page is the space's alone.
  let other = parseHTML(await drawn(undefined, false)).document
  assertEquals(
    [...other.querySelectorAll('.Group')].map((g) => g.textContent),
    [
      'Requested by agents',
      'Finish connecting',
      'Connected',
      'Available connections',
      'Other connections',
    ],
  )
  // Opened on one, it is drawn whole at the top, saying which space it is
  // connected for, and every form there posts to the page it is on.
  let opened = parseHTML(await drawn(undefined, true, 'Weather')).document
  let top = opened.querySelector('#connect')!
  assertStringIncludes(top.textContent!, 'Connected for apps in ada.')
  assert(top.querySelector('[data-connection="Weather"]'))
  assert(top.querySelector('.Card_Mark.Logo_Mark-none'))
  let actions = [...opened.querySelectorAll('form')].filter((f) =>
    f.querySelector('input[name="connection"]')
  ).map((f) => f.getAttribute('action'))
  assertEquals(new Set(actions), new Set(['/manage/ada/connections']))
  // A page opened with `?enable=` posts every form and links every card
  // with it, so the page a post draws again still offers the testing
  // integration.
  let kept = parseHTML(await drawn(['google-calendar'], true, 'Weather'))
    .document
  let posts = [
    ...[...kept.querySelectorAll('form[method="post"]')]
      .map((f) => f.getAttribute('action')!),
    ...[...kept.querySelectorAll('.Card-button')]
      .map((a) => a.getAttribute('href')!),
  ].map((at) => new URL(at, 'https://yaks.fyi'))
    .filter((to) => to.pathname == '/manage/ada/connections')
  assert(posts.length > 3)
  assertEquals(
    new Set(posts.map((to) => to.searchParams.get('enable'))),
    new Set(['google-calendar']),
  )
})

// A service this space added, saying how to get its key, as the page is handed
// it: the instructions already drawn (@yaks/connections/theirs), and what they were written as.
let HOW =
  '<p>Sign up at <a href="https://weather.test" rel="nofollow ugc">weather.test</a>.</p>'
let added = (held: Held, listed = false) => ({
  eid: 'w',
  integration: 'Weather',
  face: { ...named('Weather'), instructions: HOW },
  own: false,
  each: false,
  ...stands(held),
  account: '',
  title: '',
  lacking: [],
  access: [],
  keyed: true,
  hosts: ['api.weather.test'],
  about: {
    title: 'Weather',
    tagline: '',
    site: '',
    instructions: 'Sign up at [weather.test](https://weather.test) & <b>.',
  },
  listed,
  scopes: [],
  available: [],
  binding: 'WEATHER',
  apps: [],
  saving: '',
  instructions: '',
  failed: '',
  mailbox: null,
  mailable: false,
})
let listing = (
  held: Held,
  listed = false,
  asked?: Connections['asked'],
) =>
  desk({
    ...page,
    view: 'connections',
    drawn: [pageRow('space', '', {
      on: true,
      borrowed: [],
      list: [added(held, listed)],
      services: [],
      built: [],
      asked,
      open: asked ? undefined : 'w',
    })],
  }, env).text()

// The page as a document, its service connected, and listed or not.
let listed = async (listed = false) =>
  parseHTML(await listing('held', listed)).document
// What the button a form sends with `value` says.
let pressed = (root: ParentNode, value: string) =>
  root.querySelector(`button[value="${value}"]`)?.textContent

let fold = (within: ParentNode, title: string) =>
  [...within.querySelectorAll('details')].find((d) =>
    d.firstElementChild?.textContent == title
  )!

test('connections: the key instructions and fields are visible before app access', async () => {
  let card = async (held: Held) =>
    parseHTML(await listing(held)).document
      .querySelector('[data-connection="w"]')!
  let needed = await card('unheld')
  let fields = fold(needed, 'Enter your API key')
  assert(fields.hasAttribute('open'))
  assertEquals(
    fields.querySelector('[name=key]')?.getAttribute('type'),
    'password',
  )
  assertEquals(
    fields.querySelector('form')?.lastElementChild?.getAttribute(
      'data-save-label',
    ),
    'Save',
  )
  let advanced = fold(needed, 'Advanced')
  assert(!advanced.hasAttribute('open'))
  assertEquals(how(needed), { open: true, says: HOW })
  assertEquals(how(advanced), undefined)
  assertEquals(advanced.textContent!.includes('api.weather.test'), false)
  assert(
    !fold(await card('held'), 'Replace the API key').hasAttribute('open'),
  )
})

test('connections: a service the space added can be changed there, all but where its key goes', async () => {
  let told = fold(fold(await listed(), 'Advanced'), 'About Weather')
  assertEquals(told.querySelectorAll('form').length, 1)
  assertEquals(
    told.querySelector('[name="title"]')?.getAttribute('value'),
    'Weather',
  )
  // What the box holds, read as a browser reads it (linkedom leaves a
  // textarea's entities as they were written).
  let typed = told.ownerDocument.createElement('p')
  typed.innerHTML = told.querySelector('textarea[name="instructions"]')!
    .innerHTML
  assertEquals(
    typed.textContent,
    'Sign up at [weather.test](https://weather.test) & <b>.',
  )
  assertEquals(
    told.querySelector('form[data-save] [name=do]')?.getAttribute('value'),
    'about',
  )
  assertEquals(told.querySelector('[name="hosts"]'), null)
  assertEquals(
    told.querySelector('form')?.lastElementChild?.getAttribute(
      'data-save-label',
    ),
    'Save',
  )
})

test('connections: a service the space added is listed in the integration directory from there, or taken out', async () => {
  assertEquals(
    pressed(await listed(), 'list'),
    'List publicly',
  )
  let out = await listed(true)
  assertEquals(
    out.querySelector('a[href="/integrations#Weather"]')?.textContent,
    'public directory',
  )
  assertEquals(pressed(out, 'unlist'), 'Unlist')
})

test('connections: a page opened to add one from the directory offers it first, saying how to get its key', async () => {
  let html = await listing('held', false, {
    name: 'ESV',
    keyed: true,
    face: {
      ...named('ESV API'),
      site: 'https://api.esv.org',
      instructions: HOW,
      theirs: true,
    },
  })
  let top = parseHTML(html).document.querySelector('#connect')!
  let card = top.querySelector('.Card')!
  assertEquals(card.querySelector('h2')?.textContent, 'Connect ESV API')
  assertStringIncludes(
    top.textContent!,
    'Available to apps in ada once connected.',
  )
  assertEquals(how(card), { open: true, says: HOW })
  // Its site is its maker's word, linked as theirs.
  let site = card.querySelector('a[href="https://api.esv.org"]')!
  assertEquals(
    [site.getAttribute('href'), site.getAttribute('rel'), site.textContent],
    ['https://api.esv.org', 'nofollow ugc', 'Website'],
  )
  assertEquals(
    card.querySelector<HTMLInputElement>('[name=integration]')!.value,
    'ESV',
  )
  assertEquals(
    card.querySelector('form[data-save-reset] [data-save-label]')
      ?.getAttribute('data-save-label'),
    'Save',
  )
})

// An app's use of a connection, as a row draws it.
let used = (over: Partial<Using> = {}): Using => ({
  app: 'notes',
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
  ...over,
})
// Each submit button on the first card matching `at`, read off its markup (a
// document costs a millisecond to parse): its label, its `do`, and the app and
// cap its form posts, the form a `form` attribute names or the one around it.
let buttons = async (
  at: string,
  connections: Partial<Connections>,
  open: string,
) => {
  let html = await desk({
    ...page,
    view: 'connections',
    drawn: [pageRow('space', '', {
      on: true,
      borrowed: [],
      list: [],
      services: [],
      built: [],
      open,
      ...connections,
    })],
  }, env).text()
  let { document } = parseHTML(html)
  let card = document.querySelector(`[${at}"${open}"]`)!
  let value = (el: Element | null) => el?.getAttribute('value') ?? undefined
  return {
    card,
    text: card.textContent ?? '',
    pressed: [
      ...card.querySelectorAll('form button:not([type=button], [type=reset])'),
    ].map((b) => {
      let named = b.getAttribute('form')
      let form = named ? document.getElementById(named)! : b.closest('form')!
      return [
        b.textContent,
        value(b) ?? value(form.querySelector('input[name="do"]')),
        value(form.querySelector('[name="app"]')),
        value(form.querySelector('[name="cap"]')),
      ]
    }),
  }
}

test('connections: a site login can be saved and stays available only to app members', async () => {
  let { card } = await buttons('data-connection=', {
    list: [{
      ...added('unheld'),
      face: {
        ...named('Archive'),
        visitors: 'never',
        theirs: true,
        fields: [
          { name: 'username', label: 'Username', shown: true },
          { name: 'password', label: 'Password' },
        ],
      },
      apps: [used({ calls: 3 })],
    }],
  }, 'w')
  let credentials = fold(card, 'Sign in to Archive')
  assertEquals(
    [...credentials.querySelectorAll('input[name^="key."]')]
      .map((field) => [field.getAttribute('name'), field.getAttribute('type')]),
    [['key.username', 'text'], ['key.password', 'password']],
  )
  let save = credentials.querySelector('[data-save-slot]')!
  assertEquals(save.getAttribute('data-save-label'), 'Save')
  assertEquals(save.nextElementSibling, null)

  let apps = credentials.nextElementSibling!
  assertEquals(apps.querySelector('h3')?.textContent, 'Used by Notes')
  assertStringIncludes(apps.textContent!, 'Only app members can make requests')
  assertEquals(card.querySelector('button[value="open"]'), null)
  assertEquals(apps.querySelector('code'), null)
  let advanced = fold(card, 'Advanced')
  assert(!advanced.hasAttribute('open'))
  assertStringIncludes(advanced.textContent!, 'env.WEATHER')
  assertEquals(advanced.textContent!.includes('calls this month'), false)
  assertEquals(advanced.querySelector('[name=binding]'), null)
})

test('connections: retained credentials offer restore and a separate confirmation page', async () => {
  let html = await desk({
    ...page,
    view: 'connections',
    drawn: [pageRow('space', 'trash=1', {
      on: true,
      list: [],
      borrowed: [],
      services: [],
      built: [],
      trash: [{ id: 'saved', integration: 'Weather', at: 1 }],
    })],
  }, env).text()
  let document = parseHTML(html).document
  // Its dialog's button and its card's menu send the same form.
  let restores = [
    ...document.querySelectorAll('button[value="restore-credential"]'),
  ].map((b) => b.getAttribute('form'))
  assertEquals(restores.length, 2)
  assertEquals(new Set(restores).size, 1)
  let form = document.getElementById(restores[0]!)!
  assertEquals(form.getAttribute('action'), '/manage/ada/connections?trash=1')
  assertEquals(
    form.querySelector('input[name="retained"]')?.getAttribute('value'),
    'saved',
  )
  assertEquals(
    document.querySelector('a[href*="/confirm/credentialerase/"]')
      ?.getAttribute('href'),
    '/space/ada/confirm/credentialerase/saved',
  )
})

test('connections: a lent connection names each copy borrowing it, recalls one, and changes or stops the lend', async () => {
  let { text, pressed } = await buttons('data-connection=', {
    list: [{
      ...added('held'),
      apps: [
        used({ app: 'copy', calls: 3, cap: 5, borrower: 'Sam' }),
        used({ lends: 5 }),
      ],
    }],
  }, 'w')
  assertStringIncludes(text, 'Their copy of Notes borrows this connection.')
  assertEquals(
    pressed.filter(([, does]) => does == 'recall' || does == 'lend'),
    [
      ['Recall', 'recall', 'copy', undefined],
      ['Stop lending', 'lend', 'notes', undefined],
      ['Save', 'lend', 'notes', '5'],
    ],
  )
})

test('connections: a borrowed connection says whose it is, and gives way to a key, a sign-in or the space’s own', async () => {
  let lent: Borrowed = {
    eid: 'lent',
    integration: 'Weather',
    face: named('Weather'),
    keyed: true,
    hosts: ['api.weather.test'],
    lender: 'Jeff',
    app: used({ app: 'copy', calls: 3, cap: 100 }),
  }
  let replaced = async (borrowed: Borrowed, list: Shown[] = []) => {
    let { text, pressed } = await buttons('data-borrowed=', {
      borrowed: [borrowed],
      list,
    }, 'lent')
    assertStringIncludes(text, 'Borrowed from Jeff')
    assertStringIncludes(
      text,
      'Only app members can make requests',
    )
    return pressed
  }
  // Who may call out through it is the borrowing space's to say.
  let open = ['Allow visitors', 'open', 'copy', undefined]
  assertEquals(await replaced(lent), [
    ['Save', 'own', 'copy', undefined],
    open,
  ])
  assertEquals(await replaced({ ...lent, keyed: false }), [
    ['Connect your own', 'own', 'copy', undefined],
    open,
  ])
  assertEquals(await replaced(lent, [added('held')]), [
    ['Use your own', 'attach', 'copy', undefined],
    open,
  ])
})

test('connection dialogs have one card with the title and close in its head', async () => {
  let cases: Partial<Connections>[] = [
    ...(['held', 'unheld'] as const).map((held) => ({
      list: [{ ...added(held), face: CAL }],
      open: 'w',
    })),
    {
      borrowed: [{
        eid: 'lent',
        integration: 'Weather',
        face: CAL,
        keyed: true,
        hosts: ['api.weather.test'],
        lender: 'Jeff',
        app: used(),
      }],
      open: 'lent',
    },
    ...[true, false].map((keyed) => ({
      asked: { name: 'cal', keyed, face: CAL },
    })),
  ]
  for (let over of cases) {
    let html = await desk({
      ...page,
      view: 'connections',
      drawn: [pageRow('space', '', {
        on: true,
        list: [],
        borrowed: [],
        services: [],
        built: [],
        ...over,
      })],
    }, env).text()
    let { document } = parseHTML(html)
    let modal = document.querySelector('dialog[open]')!
    let body = modal.querySelector('.Modal_Body.Card:not([hidden])')!
    assertEquals(body.querySelectorAll('.Card').length, 0)
    let head = body.firstElementChild!
    assert(head.matches('.Card_Head'))
    assertEquals(
      head.querySelector('.Card_Title')?.textContent,
      over.asked ? 'Connect Cal' : 'Cal',
    )
    assert(head.querySelector('.Card_Mark'))
    if (!over.asked) assert(head.querySelector('.State'))
    if (over.list?.[0].held) {
      let acts = fold(body, 'Advanced')
      assertEquals(pressed(acts, 'disconnect'), 'Disconnect')
      assertEquals(pressed(head, 'disconnect'), undefined)
    }
    let close = head.querySelector('.Modal_Close[data-modal-close]')!
    assert(close.querySelector('svg.Icon'))
    // The kit's icon-only button: its only words are its hidden label.
    assertEquals(close.querySelector('.IconButton_Label')?.textContent, 'Close')
    assertEquals(close.textContent, 'Close')
    assertEquals(close.getAttribute('data-tip'), 'Close')
    assertEquals(close.getAttribute('aria-label'), 'Close')
    assertEquals(close.getAttribute('href'), '/manage/ada/connections#')
  }
})

test('an OAuth card opens its dialog for maintenance or a needed reconnect', async () => {
  let drawn = async (over: Partial<Shown>) => {
    let one = {
      ...added('held'),
      keyed: false,
      account: '81384788765712384',
      title: 'Yak Barn',
      scopes: ['bot'],
      face: {
        ...named('Weather'),
        tagline: 'Local forecasts',
        description: 'Look up the forecast for a place.',
        details: 'Uses the regional forecast API.',
        site: 'https://weather.example/',
        docs: 'https://weather.example/docs',
      },
      ...over,
    } as Shown
    let html = await desk({
      ...page,
      spaces: [{ slug: 'ada', title: 'Ada Studio', owner: true, own: true }],
      view: 'connections',
      drawn: [pageRow('space', '', {
        on: true,
        borrowed: [],
        list: [one],
        services: [],
        built: [],
        open: 'w',
      })],
    }, env).text()
    let { document } = parseHTML(html)
    let dialog = document.querySelector('[data-connection="w"]')!
    let tile = document.querySelector('.Cards .Card')!
    let button = (at: Element) => at.querySelector('button[value="reconnect"]')
    return { dialog, tile, button }
  }
  let full = await drawn({})
  let menu = full.dialog.querySelector('.Menu')
  assert(menu)
  assertEquals(full.button(menu)?.textContent, 'Sign in again')
  assertEquals(
    menu.querySelector('button[value="disconnect"]')?.textContent,
    'Disconnect',
  )
  assertEquals(full.dialog.querySelector('.Modal_Actions'), null)
  assertEquals(
    full.tile.getAttribute('href'),
    '/manage/ada/connections#Weather',
  )
  assertEquals(full.tile.querySelector('.State')?.textContent, 'Connected')
  assertStringIncludes(full.dialog.textContent!, 'Connected as Yak Barn')
  assert(!full.dialog.textContent!.includes('81384788765712384'))
  assert(!full.dialog.textContent!.includes('Reconnect to grant full access'))

  let short = await drawn({ lacking: ['identify'] })
  assertStringIncludes(
    short.dialog.textContent!,
    'Reconnect to grant full access.',
  )
  assertStringIncludes(
    short.tile.textContent!,
    'Reconnect to grant full access.',
  )
  assertEquals(short.button(short.dialog)?.textContent, 'Reconnect')
  assert(short.button(short.dialog)!.className.includes('go'))

  // A refused one signs in again the same way, in place of Connect.
  let broken = await drawn(stands('refused'))
  assertEquals(broken.button(broken.dialog)?.textContent, 'Reconnect')
  assert(broken.button(broken.dialog)!.className.includes('go'))
  assertEquals(broken.dialog.querySelector('button[value="signin"]'), null)

  let needed = await drawn({
    ...stands('unheld'),
    apps: [used({ title: 'Ada Website' })],
  })
  let connect = needed.dialog.querySelector('button[value="signin"]')!
  let reason = connect.closest('.Form_Line')!.previousElementSibling!
  assertStringIncludes(reason.textContent!, 'Lets Ada Website use Weather.')
  assertEquals(needed.dialog.querySelector('.Modal_Actions'), null)
  let main = needed.dialog.querySelector('.Modal_Main')!
  let advanced = fold(main, 'Advanced')
  assertStringIncludes(main.firstElementChild!.textContent!, 'Local forecasts')
  assertStringIncludes(
    reason.previousElementSibling!.textContent!,
    'Website · Documentation',
  )
  assertStringIncludes(
    advanced.textContent!,
    'Uses the regional forecast API.',
  )
  assert(!advanced.textContent!.includes('Look up the forecast for a place.'))
  assert(!advanced.querySelector('a[href="https://weather.example/docs"]'))
  assertEquals(
    fold(advanced, 'Visitor access').querySelector('button[value="open"]')
      ?.textContent,
    'Allow visitors',
  )
  assertStringIncludes(
    needed.dialog.textContent!,
    'Available to apps in Ada Studio once connected.',
  )

  // A key is replaced, not signed in to again.
  let keyed = await drawn({ keyed: true })
  assertEquals(keyed.button(keyed.dialog), null)
  for (let { tile } of [full, short, broken, keyed, needed]) {
    assertEquals(tile.querySelector('button, form, summary, a, input'), null)
    // Whose account it is, then one line.
    assertEquals(
      tile.querySelector('.Connection_Account')?.textContent,
      'Yak Barn · Ada Studio’s',
    )
    assert(tile.querySelectorAll('.Card_Sub').length <= 2)
  }
})

test('askConnect: how to get the key, above the box it is pasted in', async () => {
  let html = await askConnect({
    app: 'Notes',
    face: { ...CAL, instructions: HOW },
    keyed: true,
    on: true,
    held: false,
    refused: false,
    back: 'https://ada.yaks.fyi/notes/',
  }, env).text()
  let at = html.indexOf(HOW)
  assert(at > 0 && at < html.indexOf('Paste your key'), html)
})

// Every built service a key is pasted for, as its connect page draws it: each
// step of how to get the key one list item read as a sentence, and each box
// showing what its field looks like, or a row of dots.
test('askConnect: every built key service says its steps as sentences, and shows its key shape', async () => {
  for (let i of seeds().filter(keyed)) {
    let { document } = parseHTML(
      await askConnect({
        app: 'Notes',
        face: {
          ...named(i.title ?? i.name),
          instructions: await theirs(i.instructions),
          fields: fieldsOf(i),
        },
        keyed: true,
        on: true,
        held: false,
        refused: false,
        back: 'https://ada.yaks.fyi/notes/',
      }, env).text(),
    )
    for (let li of document.querySelectorAll('.More_Body .Body_Item')) {
      assert(/^\S.*[.:)]$/.test(li.textContent!.trim()), li.outerHTML)
      for (let c of li.children) {
        assert(['A', 'STRONG', 'EM', 'CODE'].includes(c.tagName), li.outerHTML)
      }
    }
    assertEquals(
      [...document.querySelectorAll('input[name^=key]')].map((b) =>
        b.getAttribute('placeholder')
      ),
      fieldsOf(i).map((f) => f.example ?? '••••••••'),
      i.name,
    )
  }
  let shapes = Object.fromEntries(
    seeds().map((i) => [i.name, fieldsOf(i).map((f) => f.example)]),
  )
  assertEquals(shapes.elevenlabs, ['sk_••••••••'])
  assertEquals(shapes.anthropic, ['sk-ant-••••••••'])
})

test('askConnect: a site login asks to sign in, never for a key', async () => {
  let { document } = parseHTML(
    await askConnect({
      app: 'Notes',
      face: {
        ...CAL,
        theirs: true,
        fields: [
          { name: 'username', label: 'Username or email', shown: true },
          { name: 'password', label: 'Password' },
        ],
      },
      keyed: true,
      on: true,
      held: false,
      refused: false,
      back: 'https://ada.yaks.fyi/notes/',
    }, env).text(),
  )
  let card = document.querySelector('.Card')!
  assertEquals(
    [...card.querySelectorAll('input[name^=key]')].map((b) =>
      b.getAttribute('type')
    ),
    ['text', 'password'],
  )
  assertEquals(
    card.querySelector('button[type=submit]')?.textContent,
    'Save sign-in details',
  )
  assert(!/\bkey\b/i.test(card.textContent!), card.textContent!)
})

test('askConnect: the app, the service, the one form, and the way back', async () => {
  let html = await askConnect({
    app: 'Notes',
    face: CAL,
    keyed: false,
    on: true,
    held: true,
    refused: false,
    back: 'https://ada.yaks.fyi/notes/',
  }, env).text()
  for (
    let text of [
      'Notes asks each person who uses it to connect their own Cal account',
      'Yours is connected',
      'Connect again',
      'href="https://ada.yaks.fyi/notes/">Back to Notes',
    ]
  ) assertStringIncludes(html, text)
  assertEquals(
    faced(parseHTML(html).document.querySelector('.Card')!),
    drawn,
  )
})

test('askConnect: whether yours is held and refused says how it stands, and how to connect it', async () => {
  let asked = async (held: boolean, refused = false) => {
    let { document } = parseHTML(
      await askConnect({
        app: 'Notes',
        face: CAL,
        keyed: false,
        on: true,
        held,
        refused,
        back: 'https://ada.yaks.fyi/notes/',
      }, env).text(),
    )
    return [
      document.querySelector('.Card_Head .State')?.textContent,
      document.querySelector('.Card_Head button')?.textContent,
    ]
  }
  assertEquals(await asked(false), [undefined, 'Connect'])
  assertEquals(await asked(true), ['Yours is connected', 'Connect again'])
  assertEquals(await asked(true, true), [
    'Yours needs reconnecting',
    'Connect again',
  ])
})

test('connections: a built integration is offered by its face, and a site is linked only at https', async () => {
  let offered = (site: string, asked = false) => {
    let cal = { name: 'cal', keyed: false, face: { ...CAL, site } }
    return desk({
      ...page,
      view: 'connections',
      drawn: [pageRow('space', asked ? 'detail=cal' : '', {
        on: true,
        borrowed: [],
        list: [],
        services: [],
        built: asked ? [] : [cal],
        catalog: {
          q: '',
          featured: [cal.face],
          kinds: [],
          found: [],
          matched: 0,
        },
        asked: asked ? cal : undefined,
      })],
    }, env).text()
  }
  // A card in the grid: its logo, name and line, and Connect.
  let tile = parseHTML(await offered(CAL.site)).document
    .querySelector('[data-found] .Card')!
  assertEquals(tile.querySelector('h2')!.textContent, 'Cal')
  assertEquals(
    tile.querySelector('img.Card_Mark')!.getAttribute('src'),
    drawn.logo,
  )
  assertEquals(
    tile.getAttribute('href'),
    '/manage/ada/connections#cal',
  )
  // Pressed, the page draws it whole: its site linked by its host.
  let card = parseHTML(await offered(CAL.site, true)).document
    .querySelector('#connect .Card')!
  assertEquals(card.querySelector('h2')!.textContent, 'Connect Cal')
  assertEquals(
    card.querySelector('img.Card_Mark')!.getAttribute('src'),
    drawn.logo,
  )
  assertEquals(
    card.querySelector('a[href="https://cal.test/"]')?.textContent,
    'Website',
  )
  let unsafe = parseHTML(await offered('javascript:alert(1)', true)).document
    .querySelector('#connect .Card')!
  assertEquals(unsafe.querySelector('a[href^="javascript:"]'), null)
  assertEquals(unsafe.textContent.includes('Website'), false)
})

test('connections: a service with its own MCP server offers signing in there beside its key', async () => {
  let face = { ...CAL, mcp: 'https://cal.test/mcp' }
  let html = await desk({
    ...page,
    view: 'connections',
    drawn: [pageRow('space', '', {
      on: true,
      list: [],
      services: [],
      borrowed: [],
      built: [{ name: 'cal', keyed: true, face }],
      asked: { name: 'cal', keyed: true, face },
    })],
  }, env).text()
  let card = parseHTML(html).document.querySelector('#connect .Card')!
  let signIn = card.querySelector('button[value="mcp-add"]')!
  assertEquals(signIn.textContent, 'Sign in with your Cal account')
  assertEquals(
    signIn.closest('form')!.querySelector('input[name="url"]')!
      .getAttribute('value'),
    'https://cal.test/mcp',
  )
  assert(
    card.querySelector('[data-save-reset] input[name="key"]'),
    'its key box stays',
  )
})

test('connections: a service reached only through its MCP server offers that one sign-in, and who uses it', async () => {
  let face = { ...CAL, mcp: 'https://cal.test/mcp' }
  let html = await desk({
    ...page,
    view: 'connections',
    drawn: [pageRow('space', '', {
      on: true,
      list: [],
      services: [],
      borrowed: [],
      built: [{ name: 'cal', keyed: false, face }],
      asked: { name: 'cal', keyed: false, face },
    })],
  }, env).text()
  let card = parseHTML(html).document.querySelector('#connect .Card')!
  assertEquals(
    [...card.querySelectorAll('button[name="do"]')].map((b) =>
      b.getAttribute('value')
    ),
    ['mcp-add'],
  )
  assertEquals(
    [...card.querySelectorAll('input[name="for"]')].map((i) =>
      i.getAttribute('value')
    ),
    ['everyone', 'me'],
  )
  assertEquals(
    card.querySelector('input[name="for"][checked]')?.getAttribute('value'),
    'me',
  )
  assert(card.textContent.includes('Who can use Cal through'))
})

test('a service detail URL is a server-open modal with its pitch, access, provider, space and Connect form', async () => {
  for (let keyed of [false, true]) {
    let face = {
      ...CAL,
      tagline: 'Team calendars',
      description: 'Cal keeps a team’s appointments together.',
      details:
        'Read calendars and create events. Access depends on the account and granted permissions.',
      docs: 'https://cal.test/docs',
      connects: keyed ? 'key' as const : 'signin' as const,
      broker: 'nango',
    }
    let catalog = {
      q: 'calendar',
      found: [],
      featured: [],
      kinds: [],
      matched: 0,
    }
    let html = await desk({
      ...page,
      view: 'connections',
      drawn: [pageRow('space', 'q=calendar&detail=cal&enable=cal', {
        on: true,
        list: [],
        services: [],
        borrowed: [],
        built: [],
        enable: ['cal'],
        catalog,
        asked: { name: 'cal', keyed, face },
      })],
    }, env).text()
    let { document } = parseHTML(html)
    let modal = document.querySelector('dialog[open]')!
    assert(modal)
    assertEquals(modal.id, 'connect')
    for (
      let text of [
        face.tagline,
        face.description,
        face.details,
        keyed
          ? 'Connects through Nango using the API key.'
          : 'Connects with OAuth through Nango.',
        'Available to apps in ada once connected.',
      ]
    ) {
      assertStringIncludes(modal.textContent!, text)
    }
    assertEquals(
      modal.querySelector('a[href="https://cal.test/"]')?.textContent,
      'Website',
    )
    assertEquals(
      modal.querySelector('a[href="https://cal.test/docs"]')?.textContent,
      'Documentation',
    )
    let form = modal.querySelector('form')!
    assertEquals(form.getAttribute('method'), 'post')
    assertEquals(
      form.querySelector('input[name=integration]')?.getAttribute('value'),
      'cal',
    )
    if (keyed) {
      assert(form.hasAttribute('data-save-reset'))
      assertEquals(
        form.querySelector('input[name=do]')?.getAttribute('value'),
        'add',
      )
      assertEquals(
        form.lastElementChild?.getAttribute('data-save-label'),
        'Save',
      )
    } else {
      assertEquals(
        form.querySelector('button[name=do]')?.textContent,
        'Connect',
      )
    }
    // A sign-in through the broker opens its page in a new tab.
    assertEquals(
      form.querySelector('button[name=do]')?.getAttribute('formtarget') ?? null,
      keyed ? null : '_blank',
    )
    assertEquals(!!form.querySelector('input[type=password]'), keyed)
    let back = '/manage/ada/connections?enable=cal'
    assertEquals(form.getAttribute('action'), `${back}&q=calendar`)
    assertEquals(
      modal.querySelector('[data-modal-close]')?.getAttribute('href'),
      `${back}&q=calendar#`,
    )
    assertEquals(
      modal.querySelector('.Modal_Backdrop')?.getAttribute('href'),
      `${back}&q=calendar#`,
    )
    assert(document.querySelector('[data-connections]')?.hasAttribute('inert'))
    assert(!modal.closest('[inert]'))
    assertStringIncludes(html, '/_connections.')
  }
})

test('a catalog service without a connectable host still opens its details', async () => {
  let html = await desk({
    ...page,
    view: 'connections',
    drawn: [pageRow('space', '', {
      on: true,
      list: [],
      services: [],
      borrowed: [],
      built: [],
      asked: {
        name: 'cal',
        keyed: false,
        available: false,
        face: {
          ...CAL,
          description: 'A calendar service.',
          details:
            'This provider does not expose an API host for this service.',
          docs: 'https://cal.test/docs',
        },
      },
    })],
  }, env).text()
  let modal = parseHTML(html).document.querySelector('dialog[open]')!
  assertStringIncludes(modal.textContent!, 'A calendar service.')
  assertStringIncludes(modal.textContent!, 'does not expose an API host')
  assert(modal.querySelector('a[href="https://cal.test/docs"]'))
  assertEquals(modal.querySelector('button[disabled]')?.textContent, 'Connect')
  assertEquals(modal.querySelector('.Modal_Body:not([hidden]) form'), null)
})

// An app's sign-in names the app in its words and its footer, and no page for
// one app links to yaks.app's home as if it were where the person is.
let linked = async (response: Response) => {
  let { document } = parseHTML(await response.text())
  return [...document.querySelector('main')!.querySelectorAll('a')]
    .map((a) => a.textContent)
}

test('pages: an app sign-in names the app, and no page for one app links to yaks.app', async () => {
  assertEquals(
    codeText('123456'),
    'yaks.app: your sign-in code is 123456. It expires in 10 minutes. Reply STOP to opt out, HELP for help.',
  )
  assertEquals(
    codeText('123456', 'Recipe box'),
    'yaks.app: your Recipe box sign-in code is 123456. It expires in 10 minutes. Reply STOP to opt out, HELP for help.',
  )
  let card = await reads(askEmail({ shop: 'Recipe box' }, env))
  assertEquals(card.says[0], 'Sign in to Recipe box')
  assertEquals(card.says.at(-1), 'Recipe box, on yaks.app')
  let pages = [
    askEmail({ shop: 'Recipe box' }, env),
    askLink('t', null, env, 'ada@example.test', { shop: 'Recipe box' }),
    askAllow('ada@example.test', 'client_id=x', 'Ada', 'c', env, 'Recipe box'),
  ]
  for (let page of pages) {
    assertEquals(
      (await linked(page)).includes('yaks.app'),
      false,
    )
  }
  let home = await reads(askEmail({}, env))
  assertEquals(home.says[0], 'Build, host and share web apps')
})
