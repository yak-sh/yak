// The Operator's chat app, drawn in process for a conversation whose session
// called tools: what a person meets on the page, the side beside it, the
// address from before the chat app, Stop reaching the Operator, and a
// conversation the provider refused, which reads as ended. Each Operator has a
// name: a new one is given one, and a renamed one goes by its new name on the
// page and in its instructions.

import { receive } from '@yaks/operator/operator-receive'
import type { Bundle } from '@yaks/graph'
import { settingsAt } from './build-door.ts'
import { checked } from '@yaks/operator/operator-persona'
import { paceOf, voiceOf } from '@yaks/speech/choices'
import type { Settings } from '@yaks/operator/operator-worn'
import { CallError } from '@yaks/tools/errors'
import { clock, test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { parseHTML } from 'linkedom'
import { type Item, ModelError } from '@yaks/model'
import { directoryOf } from './directory.ts'
import { desk } from './desk-pages.ts'
import type { Env } from './env.ts'
import { preparedPlatform as platform } from './testing.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import { rootOf } from '@yaks/operator/operator-root'
import { operatorStop } from '@yaks/operator/operator-stop'
import { inputOf } from '@yaks/session/intake'
import { inputBody } from '@yaks/operator/operator-source'
import { personalMarks } from '@yaks/operator/operator-replies'
import { CONVERSATION } from '@yaks/operator/talk-views'
import { mountAside } from '@yaks/operator/operator-aside-browser'
import { countAcross } from '@yaks/dashboard/side-browser'
import { contentsHidden, withinHiddenContents } from '@yaks/ui/container'
import { vapidKey } from '@yaks/push'
import { toolEid } from '@yaks/tools/result'
import { type Comp, identityEid } from '@yaks/graph'
import {
  chatFrame,
  chatPage,
  operatorAnswer,
  operatorBody,
  storeAnswer,
  updatesPage,
} from './operator-page.ts'
import { aboutPath } from '@yaks/dashboard/side-parts'
import { installing } from '@yaks/operator/talk-page'
import { NAMES, pick } from '@yaks/persona'
import { shown } from '@yaks/phone'
import { mailFrom } from '@yaks/platform/host'
import { waysOf } from './operator-ways.ts'
import {
  chatPath,
  dashboardPath,
  managed,
  managePath,
  manifestPath,
  spaced,
  talkPath,
} from '@yaks/platform/routes'
import { listedRows } from '@yaks/dashboard/space-apps'
import { draftEid } from '@yaks/draft'
import { line } from '@yaks/query'

/** Publish a small app through the same tools as a person using the connector. */
let released = async (
  ctx: Parameters<typeof import('./tools.ts').call>[0],
  slug: string,
  title: string,
): Promise<void> => {
  let { call: run } = await import('./tools.ts')
  await run(ctx, 'app_new', { slug, title })
  await run(ctx, 'app_files', {
    app: slug,
    files: [{ path: 'index.html', content: `<h1>${title}</h1>` }],
  })
  await run(ctx, 'app_deploy', {
    app: slug,
    message: 'Publish the app used by this check.',
  })
}

let operatorService = await hostedOperatorService()

let p = platform('operator-chat')
let person = crypto.randomUUID(), eid = crypto.randomUUID()
let dir = directoryOf(p.env.STORE)
await dir.apply({
  entities: [
    {
      entity: { eid: person },
      person: {},
      doc: { title: 'Jeff' },
      email: { address: 'jeff@example.com' },
    },
    {
      entity: { eid },
      space: { slug: 'clerk', store: 'clerk' },
      doc: { title: 'Township' },
    },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person, space: eid, role: 'owner' },
    },
  ],
}, { 'x-yak-person': person, 'x-yak-role': 'owner' })
let space = (await dir.at(eid))!
let who = { person, role: 'owner' as const, space: eid }
// The app beside the chat has a release whose files the Operator can read.
await released({ env: p.env, dir, person }, 'app1', 'Holdfast')

let call = (name: string, args: unknown): Item[] => [{
  kind: 'call',
  id: crypto.randomUUID(),
  name,
  args: JSON.stringify(args),
}]
let script = [
  call('graph_schema', {}),
  call('app_files', { op: 'list', app: 'notices' }),
  call('text_send', { text: 'Posted.' }),
  [{
    kind: 'assistant',
    text: 'The notice is **posted**.\n\n- Thursday at 7',
  } as Item],
]
// What Anthropic answered the first Operator request on Claude in Jeff's space.
let BREAKS = 'Any app errors recently?'
let REFUSED = JSON.stringify({
  type: 'error',
  error: {
    type: 'invalid_request_error',
    message:
      'tools.26.custom.input_schema: input_schema does not support oneOf',
  },
})
let told = ''
let service = operatorService(
  p.env,
  who,
  operatorModel((req) =>
    (told = String(req.instructions ?? '')) &&
      JSON.stringify(req.items).includes(BREAKS)
      ? Promise.reject(
        new ModelError('request', `400 ${REFUSED}`, undefined, {
          body: REFUSED,
        }),
      )
      : Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: script.shift() ?? [{ kind: 'assistant', text: 'Done.' }],
        cost: 0.001,
      })
  ),
)
p.env.BUILDER = service.binding
// Every message goes to the person's one conversation with the Operator.
let task = rootOf(eid, person)

let at = managePath('operator', 'clerk')
let drawn = async (open: string) => {
  let response = await chatPage(p.env, space, who, open)
  let { document } = parseHTML(await response.text())
  return { code: response.status, document }
}

// The side as a person with six apps meets it, as the space's owner or a
// member who may change it: each line it shows, in order, and where each goes.
let six = [
  'Recipe box',
  'Holdfast',
  'Book club',
  'Chores',
  'Garden log',
  'RSVP',
]
  .map((title, i) => ({
    eid: `app${i}`,
    slug: `app${i}`,
    title,
    // Recipe box and Holdfast, which the directory holds released, are live.
    source: i < 2
      ? `clerk/.releases/app${i}/0b6b4f8c-fdcc-4a38-bcbd-15bad97cee69`
      : null,
  }))
let beside = { name: '  Ada Lovelace ', apps: six }
let sided = async (
  role: 'owner' | 'editor',
  open = 'new',
  app?: string,
  admin = false,
) => {
  let { document } = parseHTML(
    await (await chatPage(
      p.env,
      space,
      { ...who, role },
      open,
      { ...beside, admin },
      app,
    )).text(),
  )
  let lines = [
    ...document.querySelectorAll(
      '.Sidebar :is(.Sidebar_Brand, .Select_Value, .SideNav_Link:not([hidden]), .Sidebar_Group)',
    ),
  ]
  // A link says its label; a mark beside it (Open, a count) is not its name.
  let name = (e: Element) =>
    (e.querySelector('.SideNav_Label') ?? e).textContent!.trim()
  return {
    document,
    said: lines.map(name),
    to: Object.fromEntries(lines.map((e) => [name(e), e.getAttribute('href')])),
  }
}
let spaces = [
  {
    eid: space.eid,
    slug: 'clerk',
    title: 'Township',
    owner: true,
    own: false,
    operator: space.operator,
  },
  {
    eid: crypto.randomUUID(),
    slug: 'jeff',
    title: 'Jeff',
    owner: true,
    own: true,
    operator: 'Wren',
  },
]
// The test's Operator serves one store, so the other space shares it.
let mill = { ...space, slug: 'mill', title: 'Mill Pond', operator: 'Fern' }
// Until the person writes, the space's address is a new chat.
let fresh = await drawn('new')
let greeted = await sided('owner', 'new')
let chosen = await sided('owner', 'new', 'app1')
let unchosen = await Promise.all(
  ['nope', undefined].map((other) => sided('owner', 'new', other)),
)
let whose = await Promise.all(
  [space, mill].map(async (at) =>
    parseHTML(
      await (await chatPage(p.env, at, who, 'new', { spaces })).text(),
    ).document
  ),
)
let request = await receive(service.store, {
  space: eid,
  person,
  channel: 'chat',
}, 'Post a special meeting Thursday at 7 about the road millage.')
// The first alarm runs out of time before it can work the conversation.
await service.drain(0)
let page = await drawn('new')
let own = await chatPage(p.env, space, who, task)
let byRequest = await drawn(request)
let home = page
let gone = await drawn(crypto.randomUUID())
let text = (s: string) =>
  [...page.document.querySelectorAll(s)].map((e) => e.textContent?.trim())

test('the page a send opened lends the screen of that send, and no other page does', () => {
  // What the page's script tells `operatorScreen` it was opened by.
  let sent = ({ document }: { document: Document }) => {
    let script = document.querySelector('script[data-operator-chat]')!
      .textContent!
    let open = JSON.parse(/^let open = (.+)$/m.exec(script)![1])
    let by = /operatorScreen\(document, '[^']+', (\w+), signal\)/.exec(script)!
    return by[1] == 'open' ? open : by[1]
  }
  assertEquals([byRequest, page, fresh].map(sent), [
    request,
    'undefined',
    'undefined',
  ])
})

test('a conversation opens in the chat app: its words, each step in plain words, and the reply', () => {
  assertEquals(page.code, 200)
  assertEquals(text('[data-title]'), [CONVERSATION])
  // the yak sits beside the box
  assert(page.document.querySelector('#ask .Composer > img[data-idle]'))
  assertEquals(text('.Transcript_Bubble'), [
    'Post a special meeting Thursday at 7 about the road millage.',
  ])
  // Each step said from the person's side, as what it did for them, or
  // tried to: the step names the app and the person it acted on. The turn's
  // steps are one line, opening on them, named for the change it tried (the
  // text) over what it read.
  assertEquals(
    text(
      '.Transcript_Lines .Transcript_StepText:not(.More_Body .More_Body *, .Transcript_Latest *)',
    ),
    [
      'Tried texting Jeff',
      ', and 3 more',
      `The context ${space.operator} was given`,
      'Checked what the data looks like',
      'Tried listing the files of notices',
      'Tried texting Jeff',
    ],
  )
  assertEquals(
    page.document.querySelector('.Transcript_Reply strong')?.textContent,
    'posted',
  )
  assertEquals(text('.Transcript_Reply li'), ['Thursday at 7'])
  // These entries share one time, above the first message.
  assertEquals(
    text('.Transcript_Lines .Transcript_When'),
    ['just now'],
  )
  assert(page.document.querySelector('.Transcript_Row')!.firstElementChild!
    .matches('.Transcript_Divider'))
  let said = page.document.querySelector('[data-conversation]')!.cloneNode(
    true,
  ) as Element
  assertEquals(said.querySelector('.Transcript_Error details'), null)
  said.querySelectorAll('.More').forEach((d) => {
    if (d.querySelector('summary')!.textContent!.startsWith('The context')) {
      d.remove()
    }
  })
  assertEquals(said.innerHTML.includes('<pre'), false)
  assertEquals(said.textContent?.includes('"'), false)
  assertEquals(text('.Transcript_Error > p'), [
    'This step did not work, so the Operator went on without it.',
    'This step did not work, so the Operator went on without it.',
  ])
  // A failed step opens on what it was for that its title doesn't say.
  assertEquals(text('.More-no .Pairs-nested dt'), ['Text'])
  // Done: nothing is said to be under way, and Stop is not offered.
  assertEquals(page.document.querySelector('[data-pending]'), null)
  assertEquals(
    page.document.querySelector('#ask .Composer_Stop')?.textContent,
    'Stop',
  )
})

test("the space's address opens the person's one conversation, and a new chat until they have one", () => {
  // Its own address sends the person there, as links to it from before do.
  assertEquals([own.status, own.headers.get('location')], [
    303,
    chatPath('clerk'),
  ])
  assertEquals(
    home.document.querySelector('[data-task]')?.getAttribute('data-task'),
    task,
  )
  assertEquals(home.document.querySelector('.Talk_Hello'), null)
  assertEquals(fresh.document.querySelector('[data-task]'), null)
  assertEquals(
    byRequest.document.querySelector('[data-task]')?.getAttribute('data-task'),
    task,
  )
  assertEquals(byRequest.document.querySelector('[name=task]'), null)
})

let manifest = await installing(space).json()
test('the space installs to a home screen and opens its Dashboard', () => {
  let { document } = fresh
  let attr = (selector: string, name: string) =>
    document.querySelector(selector)?.getAttribute(name)
  assertEquals(attr('link[rel=manifest]', 'href'), manifestPath('clerk'))
  assertEquals(managed(manifestPath('clerk')), {
    space: 'clerk',
    view: 'operator',
    manifest: true,
  })
  assertEquals(attr('link[rel=manifest]', 'crossorigin'), 'use-credentials')
  assertEquals(
    attr('link[rel=apple-touch-icon]', 'href'),
    '/connector-512.png',
  )
  assertEquals(
    [...document.querySelectorAll('meta[name=theme-color]')]
      .map((m) => [m.getAttribute('media'), m.getAttribute('content')]),
    [
      ['(prefers-color-scheme: light)', '#fdf7ee'],
      ['(prefers-color-scheme: dark)', '#2b231f'],
    ],
  )
  assertEquals(
    attr('meta[name=apple-mobile-web-app-capable]', 'content'),
    'yes',
  )
  assertEquals(
    attr('meta[name=apple-mobile-web-app-title]', 'content'),
    space.operator,
  )
  assertEquals(
    installing(space).headers.get('content-type'),
    'application/manifest+json',
  )
  // Its id is the address it was installed at before the chat moved under
  // `/operator`, so a home screen's app stays the one installed.
  assertEquals(manifest, {
    id: dashboardPath('clerk'),
    name: `${space.operator}, Township’s Operator`,
    short_name: space.operator,
    start_url: dashboardPath('clerk'),
    scope: '/',
    display: 'standalone',
    background_color: '#fdf7ee',
    theme_color: '#fdf7ee',
    color_scheme_dark: { background_color: '#2b231f', theme_color: '#2b231f' },
    icons: [{ src: '/connector-512.png', type: 'image/png', sizes: '512x512' }],
  })
})

let owner = await sided('owner')
let member = await sided('editor')
let admin = await sided('owner', 'new', undefined, true)
let library = parseHTML(
  await desk({
    space: space.slug,
    apps: six,
    view: 'apps',
    spaceEid: space.eid,
    drawn: listedRows('person', space.eid, six),
  }, p.env).text(),
).document

test('the sidebar and Apps page ask for the same app icons', () => {
  let sources = (page: Document, selector: string) =>
    [...page.querySelectorAll(selector)].map((mark) => [
      mark.querySelector('img')?.getAttribute('src') ?? '',
      mark.getAttribute('style') ?? '',
      mark.getAttribute('data-app-mark') ?? '',
    ]).sort(([a], [b]) => a.localeCompare(b))
  let sidebar = (doc: Document) => sources(doc, '[data-fit-list] .Sidebar_Icon')
  let icons = sidebar(owner.document)
  assertEquals(icons, sources(library, '#apps .Rows_Mark'))
  assertEquals(icons, sidebar(chosen.document))
  assert(
    icons.every(([src, style, letter]) =>
      src.includes('?display&v=') && /--app-mark:\s*#[0-9a-f]{6}/.test(style) &&
      /^\S$/u.test(letter)
    ),
  )
})

test('the side holds the space, its Dashboard, the Operator, Tasks, Updates, the apps and Manage', () => {
  let op = space.operator
  let manage = [
    ['Apps', 'apps'],
    ['People', 'people'],
    ['Visits', 'visits'],
    ['Connections', 'connections'],
    ['Operator settings', 'operator'],
    ['Space settings', 'settings'],
    ['Domains', 'domains'],
    ['Billing', 'billing'],
    ['Trash', 'trash'],
  ] as const
  assertEquals(owner.said, [
    'yaks.app',
    'Township',
    'Dashboard',
    op,
    'Tasks',
    'Updates',
    'Manage',
    ...manage.map(([label]) => label),
    'Edit apps',
    'Recipe box',
    'Holdfast',
    'Book club',
    'Chores',
    'Garden log',
    'RSVP',
    'Your account',
  ])
  // Each app opens beside the conversation on screen.
  assertEquals(owner.to, {
    'yaks.app': dashboardPath('clerk'),
    Township: null,
    Dashboard: dashboardPath('clerk'),
    [op]: chatPath('clerk'),
    Tasks: talkPath('tasks', 'clerk'),
    Updates: talkPath('updates', 'clerk'),
    'Edit apps': null,
    'Recipe box': aboutPath('clerk', 'app0'),
    Holdfast: aboutPath('clerk', 'app1'),
    'Book club': aboutPath('clerk', 'app2'),
    Chores: aboutPath('clerk', 'app3'),
    'Garden log': aboutPath('clerk', 'app4'),
    RSVP: aboutPath('clerk', 'app5'),
    Manage: managePath('apps', 'clerk'),
    ...Object.fromEntries(
      manage.map(([label, view]) => [label, managePath(view, 'clerk')]),
    ),
    'Your account': managePath('account'),
  })
  // The conversation on screen is the side's current tab.
  assertEquals(
    owner.document.querySelector('.SideNav [aria-current="page"]')?.textContent,
    op,
  )
  assertEquals(
    !!owner.document.querySelector('[data-side-part="side-apps"]')
      ?.querySelector('[data-fit-list][aria-labelledby="side-apps"]'),
    true,
  )
  // A member may open none of the settings but the Operator's.
  let others = manage.map(([label]) => label)
    .filter((label) => label != 'Operator settings')
  assertEquals(
    member.said,
    owner.said.filter((s) => !others.some((label) => label == s)),
  )
  assertEquals(member.to.Manage, managePath('operator', 'clerk'))
  // The platform's admin alone has Admin, above their account.
  assertEquals(admin.said, [
    ...owner.said.slice(0, -1),
    'Admin',
    'Your account',
  ])
  assertEquals(admin.to.Admin, '/admin')
})

test('the page lists every way to reach the Operator below its helpers, each one tap, and adds a platform not set up', async () => {
  let ways = {
    email: 'clerk@yaks.app',
    text: '+15550100',
    call: '+15550100',
    places: [
      {
        platform: 'Chat',
        server: 'Barn',
        room: 'general',
        href: 'https://chat.example/g1/c1',
      },
      { platform: 'Chat', href: 'https://chat.example/g2' },
    ],
    unset: [{ platform: 'Talk', integration: 'talk-bot', testing: true }],
  }
  let { document } = parseHTML(
    await (await chatPage(p.env, space, who, 'new', { ...beside, ways }))
      .text(),
  )
  let section = document.querySelector('[data-reach]')!
  let open = document.querySelector('[data-aside-open]')!
  // Nothing running: the button wears its glyph and an empty glance.
  assertEquals(open.querySelector('[data-glance]')?.textContent, '')
  assertEquals(open.getAttribute('href'), '#aside')
  assertEquals(open.getAttribute('aria-label'), 'Open the conversation panel')
  assertEquals(
    section.querySelector('#reach')?.textContent,
    `Contact ${space.operator}`,
  )
  // Contact remains visible when there are no helpers to list.
  let happening = section.previousElementSibling!
  assert(happening.querySelector('[data-helpers]'))
  assert(contentsHidden(happening))
  assert(!contentsHidden(section.closest('[data-aside]')!))
  assertEquals(
    document.querySelector('.Sidebar [data-reach], #side-reach'),
    null,
  )
  assertEquals(
    [...section.querySelectorAll('a')].map((a) => [
      a.textContent!.trim(),
      a.getAttribute('href'),
      a.getAttribute('data-tip'),
    ]),
    [
      ['Email', 'mailto:clerk@yaks.app', null],
      ['Call', 'tel:+15550100', null],
      ['Text', 'sms:+15550100', null],
      ['Chat', 'https://chat.example/g1/c1', 'Open #general in Chat'],
      ['Chat', 'https://chat.example/g2', 'Open Chat'],
    ],
  )
  // The address and the one number, each selectable with a copy button.
  assertEquals(
    [...section.querySelectorAll('.Copy')].map((c) => [
      c.querySelector('.Copy_Text')?.textContent,
      c.querySelector('.Copy_Go')?.getAttribute('aria-label'),
    ]),
    [
      ['clerk@yaks.app', 'Copy the address'],
      [shown('+15550100'), 'Copy the number'],
    ],
  )
  // The one button that adds the platform, back to this page after.
  let form = section.querySelector('form')!
  assertEquals(
    form.getAttribute('action'),
    `${managePath('connections', 'clerk')}?enable=talk-bot`,
  )
  assertEquals(
    Object.fromEntries(
      [...form.querySelectorAll('input')].map((i) => [i.name, i.value]),
    ),
    { do: 'add', integration: 'talk-bot', back: chatPath('clerk') },
  )
  assertEquals(
    form.querySelector('button')?.textContent?.trim(),
    'Add to Talk',
  )
})

test('the Operator’s opening frame draws the pane its page keeps, and the page only adds below it', async () => {
  let ways = await waysOf(p.env, space, true, [])
  // The parts the pane shows, top to bottom, and the box's tools after them.
  let pane = async (drawing: Promise<Response>) => {
    let { document } = parseHTML(await (await drawing).text())
    let body = document.querySelector('#aside .Frame_AsideBody')!
    return [
      ...[...body.querySelectorAll(':scope > *, :scope > * > *')]
        .filter((el) => !el.closest('[hidden]') && !withinHiddenContents(el))
        .map((el) => el.getAttribute('class') ?? el.localName),
      ...[...document.querySelectorAll('#ask .Composer_Tools > *')]
        .filter((el) => !el.hasAttribute('hidden'))
        .map((el) => `box ${el.getAttribute('class')}`),
    ]
  }
  for (let beside of [{}, { ways }]) {
    let frame = await pane(chatFrame(p.env, space, who, 'new', beside))
    let page = await pane(chatPage(p.env, space, who, 'new', beside))
    assert(frame.some((c) => c.includes('ConnectedAgents')), String(frame))
    assert(frame.some((c) => c.includes('Composer_Voice')), String(frame))
    let boxed = (parts: string[]) => parts.filter((c) => c.startsWith('box '))
    assertEquals(boxed(page), boxed(frame))
    let panes = (parts: string[]) => parts.filter((c) => !c.startsWith('box '))
    assertEquals(panes(page).slice(0, panes(frame).length), panes(frame))
  }
})

test('a space with no chat connection is reached by its address, and offers no platform to anyone but its owner', async () => {
  let editor = await waysOf(p.env, space, false, [])
  assertEquals(editor.email, mailFrom(space.slug, null, p.env))
  assertEquals([editor.places, editor.unset], [[], []])
})

test('a new chat greets the person by name, with ways to start over the box', () => {
  let { document } = greeted
  // The ways to start come before the box, which keeps its place at the foot.
  assertEquals(
    [...document.querySelectorAll('.Talk_Starts, .Talk_Box')].map((n) =>
      n.matches('.Talk_Box')
    ),
    [false, true],
  )
  assertEquals(
    document.querySelector('.Talk_Hello h2')?.textContent,
    'What can I do for you, Ada?',
  )
  assertEquals(
    [...document.querySelectorAll('.Talk_Starts [data-say]')].map((b) => [
      b.textContent,
      b.getAttribute('data-say'),
    ]),
    [
      ['Make a new app', 'Make me an app for '],
      ['Change Recipe box', 'In Recipe box, '],
      ['Something isn’t working', 'Something isn’t working: '],
      [`What can ${space.operator} do?`, 'What can you do for me?'],
    ],
  )
  // Nothing needs the person yet: nothing beside the conversation, and no
  // count anywhere.
  assertEquals(document.querySelector('.Talk_Lists'), null)
  assertEquals(document.querySelector('.Badge:not([hidden])'), null)
  assertEquals(fresh.code, 200)
  assertStringIncludes(
    fresh.document.querySelector('.Talk_Hello')!.textContent!,
    'What can I do for you?',
  )
  assertEquals(fresh.document.querySelector('#ask [name=say]') != null, true)
  assertEquals(
    fresh.document.querySelector('.Talk_Starts button')?.textContent,
    'Make a new app',
  )
})

test('a chat that is gone says so, with no box', () => {
  assertEquals(gone.code, 404)
  assertEquals(gone.document.querySelector('#ask [name=say]'), null)
})

test('an app chosen in the side opens a chat about it, with the app live beside it', () => {
  let { document, said } = chosen
  let app = document.querySelector('.Talk_App')!
  assertEquals(
    app.querySelector('iframe')?.getAttribute('src'),
    'https://clerk.yaks.app/app1/',
  )
  assertEquals(app.querySelector('.Identity_Text b')?.textContent, 'Holdfast')
  let current = [...document.querySelectorAll('.SideNav_Link[aria-current]')]
  assertEquals(
    current.map((a) => [
      a.textContent,
      a.getAttribute('aria-current'),
      a.classList.contains('SideNav_Link-on'),
    ]),
    [['Holdfast', 'page', true]],
  )
  assertEquals(
    document.querySelector('.Talk_Hello h2')?.textContent,
    'What should change in Holdfast?',
  )
  // The words sent say which page and app are open; a chat about an app is
  // not where the person lands, so it holds no ways to start.
  assertEquals(
    document.querySelector('#ask [name=app]')?.getAttribute('value'),
    'app1',
  )
  assertEquals(
    document.querySelector('#ask [name=page]')?.getAttribute('value'),
    aboutPath('clerk', 'app1'),
  )
  assertEquals(document.querySelector('.Talk_Starts'), null)
  // On a phone, the bar switches to the app, and the app back to the chat.
  assertEquals(
    document.querySelector('.Talk_Show')?.getAttribute('href'),
    '#app',
  )
  assertEquals(app.id, 'app')
  assertEquals(app.querySelector('.Talk_Back')?.getAttribute('href'), '#')
  assertEquals(said.includes('Holdfast'), true)
  // An app the person may not open, or none, opens nothing beside the chat.
  for (let { document } of unchosen) {
    assertEquals(document.querySelector('.Talk_App, #ask [name=app]'), null)
    assertEquals(
      document.querySelector('#ask [name=page]')?.getAttribute('value'),
      chatPath('clerk'),
    )
  }
})

test("an app opens beside the person's one conversation, its words on screen from the first frame", async () => {
  let words = 'Post a special meeting Thursday at 7 about the road millage.'
  let { document } = await sided('owner', 'new', 'app1')
  assertEquals(
    document.querySelector('.Talk_App')?.getAttribute('data-app'),
    'app1',
  )
  assertEquals(
    document.querySelector('.Transcript_Bubble')?.textContent?.trim(),
    words,
  )
  assertEquals(document.querySelector('.Talk_Hello'), null)
  assertEquals(
    document.querySelector('#ask [name=app]')?.getAttribute('value'),
    'app1',
  )
  // From the space's address, or Updates, an app opens beside that
  // conversation too.
  let fresh = await sided('owner', 'new', 'app1')
  assertEquals(fresh.to.Holdfast, aboutPath('clerk', 'app1'))
  assertEquals(
    fresh.document.querySelector('.Transcript_Bubble')?.textContent?.trim(),
    words,
  )
  let updates = parseHTML(
    await (await updatesPage(p.env, space, who, beside)).text(),
  ).document
  // Updates shows no conversation, so its apps open at the space's address,
  // which is that conversation.
  assertEquals(
    [...updates.querySelectorAll('.SideNav_Link')]
      .find((a) => a.textContent == 'Holdfast')?.getAttribute('href'),
    aboutPath('clerk', 'app1'),
  )
})

test('the box asks for a message to the Operator by name', async () => {
  let { document } = await sided('owner')
  assertEquals(
    document.querySelector('#ask textarea')?.getAttribute('placeholder'),
    `Message ${space.operator}`,
  )
})

test('Updates from the Operator opens beside the same side', async () => {
  let { document } = parseHTML(
    await (await updatesPage(p.env, space, who, beside)).text(),
  )
  assertEquals(
    document.querySelector('[data-title]')?.textContent,
    'Updates',
  )
  assertEquals(
    document.querySelector('.SideNav [aria-current="page"]')
      ?.getAttribute('href'),
    talkPath('updates', 'clerk'),
  )
  assertEquals(spaced(talkPath('updates', 'clerk')), {
    space: 'clerk',
    view: 'updates',
  })
})

test("the chat app says whose Operator it is, and opens another space's", () => {
  for (
    let [at, name, document] of [
      [space, 'Township', whose[0]],
      [mill, 'Mill Pond', whose[1]],
    ] as const
  ) {
    let said = (s: string) => document.querySelector(s)?.textContent?.trim()
    assertEquals(
      said('title'),
      `${CONVERSATION} · ${at.operator} · yaks.app`,
    )
    assertEquals(said('.Sidebar_Whose .Select_Value'), name)
    assertEquals(said('.Toolbar_Sub'), `${at.operator}, ${name}’s Operator`)
    assertStringIncludes(said('.Talk_Hello')!, `Ask ${at.operator}`)
    // the yak waits beside the box, played by its script (mascot.ts `idle`)
    assert(document.querySelector('#ask .Composer > img[data-idle]'))
    assert(document.querySelector('script[src$="/idle.js"]'))
    assertEquals(
      [...document.querySelectorAll('.Sidebar_Whose .Menu_Item small')].map((
        a,
      ) => a.textContent),
      [
        ...(at == mill ? ['Fern'] : []),
        space.operator,
        'Wren',
      ],
    )
    assertEquals(
      [...document.querySelectorAll('.Sidebar_Whose [data-space-choice]')].map((
        a,
      ) => a.getAttribute('href')),
      [
        ...(at == mill ? [chatPath('mill')] : []),
        chatPath('clerk'),
        chatPath('jeff'),
      ],
    )
  }
})

let settings = parseHTML(
  await desk({
    space: space.slug,
    apps: [],
    operator: await operatorBody(p.env, space, who),
    view: 'operator',
  }, p.env).text(),
).document
test("the settings heading opens the Operator's chat without listing conversations", () => {
  let content = settings.querySelector('.Desk_Content')!
  assertEquals(content.textContent?.includes(CONVERSATION), false)
  let hrefs = [...content.querySelectorAll('a')].map((a) =>
    a.getAttribute('href')
  )
  let action = settings.querySelector('.Desk_Head a.Button-go')
  assertEquals(action?.getAttribute('href'), chatPath('clerk'))
  assertEquals(action?.textContent, 'Open chat')
  assertEquals(hrefs.includes(chatPath('clerk')), false)
  assertEquals(hrefs.includes(chatPath('clerk', task)), false)
  assertEquals(content.querySelector('.Rows_Name'), null)
  assertEquals(content.querySelector('[data-task]'), null)
  assertEquals(content.querySelector('[name=say]'), null)
})

let answer = (path: string, init?: RequestInit) =>
  operatorAnswer(
    new Request(new URL(path, 'https://yaks.app'), init),
    p.env,
    space,
    who,
  )
let moved = (await answer(`${at}?open=${task}`))!
let stopped = await (await storeAnswer(
  new Request(`https://yaks.app${at}/apply`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify([operatorStop(task)]),
  }),
  p.env,
  space,
  who,
  'apply',
)).json()
let talk = await (await answer(`${at}?talk=${task}`))!.json()
test('an address from before the chat app is sent to its conversation there', () => {
  assertEquals(moved.status, 301)
  assertEquals(
    new URL(moved.headers.get('location')!).pathname,
    chatPath('clerk', task),
  )
  assertEquals(spaced(chatPath('clerk', task)), {
    space: 'clerk',
    view: 'operator',
    open: task,
  })
  assertEquals(spaced(chatPath('clerk')), {
    space: 'clerk',
    view: 'operator',
    open: 'new',
  })
  assertEquals(managed(`${at}/x`), null)
})

test('Stop from the page reaches the Operator', () => {
  assertEquals(stopped, [{ entity: { eid: task } }])
})

test('a conversation read again carries its title and its lines', () => {
  assertEquals(talk.task, task)
  assertStringIncludes(talk.html, 'Transcript_Reply')
})

test('a lost chat receipt preserves the message and newer typing', async () => {
  let time = clock()
  let request = crypto.randomUUID()
  let writer = crypto.randomUUID()
  let place = `operator:${task}`
  let draft = draftEid(person, place)
  let say = 'Keep this message through a reset.'
  let writeDraft = (text: string, over: string, order: number) =>
    service.store.g.apply([{
      entity: { eid: draft },
      draft: { by: person, place, text },
      typed: { over, writer, order },
      $actor: { by: person },
    }])
  await writeDraft(say, '', 1)
  let sends = 0
  let lost = Promise.withResolvers<void>()
  let BUILDER: Env['BUILDER'] = {
    idFromName: (name) => name,
    get: (name) => ({
      fetch: async (req: Request) => {
        let response = await service.binding.get(name).fetch(req)
        if (new URL(req.url).pathname != '/api/apply') return response
        if (++sends != 1) return response
        assertEquals(response.status, 200)
        await response.body?.cancel()
        await writeDraft('New words', '', 3)
        lost.resolve()
        throw Object.assign(new Error('Network connection lost.'), {
          remote: true,
          retryable: true,
        })
      },
    }),
  }
  let body = new FormData()
  body.set('request', request)
  body.set('say', say)
  body.set(
    'draft',
    JSON.stringify([{
      draft: { place, text: '' },
      typed: { over: say, writer, order: 2, confirmed: 1 },
    }]),
  )
  let sent = operatorAnswer(
    new Request(`https://yaks.app${at}`, { method: 'POST', body }),
    { ...p.env, BUILDER, CLOCK: time },
    space,
    who,
  )
  let receipt = sent.then((r) => r!.json())
  await Promise.race([lost.promise, receipt])
  await time.advance(100)
  assertEquals((await receipt).request, request)
  assertEquals(sends, 2)
  let [kept, next] = await service.store.g.get([request, draft])
  assertEquals((kept?.doc as Comp | undefined)?.body, say)
  assertEquals((next?.draft as Comp | undefined)?.text, 'New words')
  assertEquals(
    (await service.store.g.read(line`.effect.target=${request}`)).length,
    1,
  )
})

for (
  let [say, reference] of [
    ['Move this to Friday.', {
      id: inputOf(request),
      text: 'the road millage',
    }],
    ['What is this?', { id: request, text: 'The notice', entity: true }],
  ] as const
) {
  let reply = crypto.randomUUID()
  let responding = new FormData()
  responding.set('request', reply)
  responding.set('say', say)
  responding.set('replyTo', JSON.stringify(reference))
  await answer(at, { method: 'POST', body: responding })
  await service.drain()
  let [saved, admitted] = await service.store.g.get([reply, inputOf(reply)])
  let { id, text } = reference
  test(`the Operator reads the reference separately from “${say}”`, async () => {
    let body = String((admitted.content as Comp).body)
    assertEquals(body, say)
    let read = inputBody(admitted, body)
    assertStringIncludes(read, id)
    assert(read.endsWith(body))
    if ('entity' in reference) {
      assertStringIncludes(read, 'graph_show')
      assert(!read.includes(text))
      let marks = await personalMarks(service.store.g, [admitted])
      assertEquals(marks[admitted.entity.eid], { replyTo: reference })
    } else {
      assertEquals(saved.operator_reply, { to: id, quote: text })
      assertStringIncludes(read, text)
    }
  })
}

let broke = await receive(service.store, {
  space: eid,
  person,
  channel: 'chat',
}, BREAKS)
await service.drain()
// The second message reaches the same conversation, opened by its request.
let crashed = (await drawn(broke)).document
let reread = await (await answer(`${at}?talk=${broke}`))!.json()
test('a conversation the provider refused reads as ended: no Stop, nothing under way, plain words', () => {
  let thread = crashed.querySelector('[data-task]')!
  assertEquals(thread.getAttribute('data-task'), task)
  assertEquals(thread.hasAttribute('data-pending'), false)
  assertEquals(crashed.querySelector('.Transcript_Status'), null)
  let last = (s: string) => [...crashed.querySelectorAll(s)].at(-1)
  assertEquals(
    last('.Transcript_Error > p')?.textContent,
    'Your message is saved. The Operator could not get an answer from the model. Review the completed steps before asking to continue.',
  )
  // The provider's own words are nowhere on the page.
  assertEquals(thread.innerHTML.includes('invalid_request_error'), false)
  assertEquals(reread.html.includes('data-pending'), false)
})

let headers = { 'x-yak-person': person, 'x-yak-role': 'owner' }
let orchard =
  (await dir.at(await dir.mint(person, 'orchard', 'Orchard', headers)))!
let pond = (await dir.at(await dir.mint(person, 'pond', 'Pond', headers)))!
test('a new Operator is given a name, clear of the Operators its person already reaches', () => {
  assertEquals(space.operator, pick(eid))
  for (let s of [orchard, pond]) assertEquals(NAMES.includes(s.operator), true)
  assertEquals(new Set([space, orchard, pond].map((s) => s.operator)).size, 3)
})

let grove = (await dir.at(
  await dir.mint(person, 'grove', 'Grove', headers, { operator: ' Menno ' }),
))!
test("a new Operator wears the name it was given, unless another of its people's goes by it", async () => {
  assertEquals(grove.operator, 'Menno')
  await assertRejects(
    () =>
      dir.mint(person, 'grove2', 'Grove', headers, {
        operator: orchard.operator.toLowerCase(),
      }),
    CallError,
    `called ${orchard.operator.toLowerCase()}`,
  )
})

// What the settings page's Save bar writes through its door (reach-door.ts):
// the settings asked for, checked, on the Operator's persona.
let setting = async (set: Settings) => {
  try {
    let now = await settingsAt(
      p.env,
      (await dir.at(eid))!,
      who,
      checked(set, { voiceOf, paceOf }),
    )
    return { status: 200, json: { name: now.operator } }
  } catch (e) {
    if (!(e instanceof CallError)) throw e
    return { status: 400, json: { message: e.message } }
  }
}
let rename = (name: string) => setting({ name })
let empty = await rename('  ')
let renamed = await rename('  Marlowe   Quince ')
let after = (await dir.at(eid))!
let again = parseHTML(
  await (await chatPage(p.env, after, who, 'new')).text(),
).document
let named = parseHTML(await operatorBody(p.env, after, who)).document
await receive(service.store, {
  space: eid,
  person,
  channel: 'chat',
}, 'Who are you?')
await service.drain()
test('a renamed Operator goes by its new name in its chat app, its settings and its instructions', () => {
  assertEquals(empty.status, 400)
  assertEquals(renamed.json, { name: 'Marlowe Quince' })
  assertEquals(after.operator, 'Marlowe Quince')
  assertEquals(
    again.querySelector('.Toolbar_Sub')?.textContent,
    'Marlowe Quince, Township’s Operator',
  )
  assertEquals(
    named.querySelector('#name [name=name]')?.getAttribute('value'),
    'Marlowe Quince',
  )
  assertStringIncludes(told, 'You are Marlowe Quince, the Operator of clerk')
})

// A Voice card saved through its door, then the settings drawn again.
let voiced = async (voice: string, speed = 'brisk') => {
  let saved = await setting({ voice, voice_speed: speed })
  let { document } = parseHTML(
    await operatorBody(
      { ...p.env, DEEPGRAM_API_KEY: 'a', OPENAI_VOICE_KEY: 'b' } as never,
      (await dir.at(eid))!,
      who,
    ),
  )
  return {
    status: saved.status,
    voice: document.querySelector('#voice [name=voice]:checked')
      ?.getAttribute('value'),
    speed: document.querySelector('#voice [name=voice_speed]:checked')
      ?.getAttribute('value'),
    models: document.querySelectorAll(
      '#voice [name=voice_model], #voice [name=voice_backend]',
    ).length,
  }
}
test('the Voice card shows back the voice and speed each save picked, and offers no model', async () => {
  for (
    let [voice, speed] of [
      ['aura-2-pandora-en', 'relaxed'],
      ['cedar', 'brisk'],
      ['marin', 'normal'],
    ]
  ) {
    assertEquals(await voiced(voice, speed), {
      status: 200,
      voice,
      speed,
      models: 0,
    })
  }
  // A speed not listed is refused, and the last save stays.
  assertEquals(await voiced('cedar', 'zippy'), {
    status: 400,
    voice: 'marin',
    speed: 'normal',
    models: 0,
  })
})

test("a voice the platform's talking model can't speak in gives way on the Voice card to the one its calls use", async () => {
  let { BASE } = await import('@yaks/model/app-models')
  let { KERNEL } = await import('@yaks/store/meta')
  let { meta } = await import('./speaks.ts')
  let platformCalls = (speech: Record<string, string | null>) =>
    meta(p.env).apply([{ entity: { eid: BASE }, speech }], KERNEL)
  await platformCalls({ model: 'gpt-live-1.1', backend: 'operator' })
  try {
    let shown = await voiced('aura-2-pandora-en', 'normal')
    assertEquals([shown.status, shown.voice], [200, 'cedar'])
  } finally {
    await platformCalls({ model: null, backend: null })
  }
})

test('a helper whose steps its person’s machine answered says it runs there', async () => {
  let helper = crypto.randomUUID()
  let model = identityEid('model', ['claude-sonnet-5-5'])
  let machine = identityEid('provider', ['machine'])
  await service.store.g.apply([
    { entity: { eid: model }, model: { name: 'claude-sonnet-5-5' } },
    { entity: { eid: machine }, provider: { name: 'machine' } },
    {
      entity: { eid: helper },
      session: { id: helper },
      spawned: { parent: task },
      operator_session: { space: eid, person },
    },
    {
      entity: { eid: crypto.randomUUID() },
      entry: { session: helper },
      content: { body: 'Draft the game' },
      using: { model, provider: machine },
    },
  ], { trusted: true })
  let { document } = await sided('owner', helper)
  assertEquals(
    document.querySelector('[data-self] [data-runs]')?.textContent,
    'Your machine · Sonnet 5.5',
  )
})

test('a helper’s page is zoomed in: one line in the bar, the way back out, its row in the aside, and where words go', async () => {
  let helper = crypto.randomUUID()
  let model = identityEid('model', ['claude-sonnet-5-5'])
  await service.store.g.apply([
    { entity: { eid: model }, model: { name: 'claude-sonnet-5-5' } },
    {
      entity: { eid: helper },
      session: { id: helper },
      spawned: { parent: task },
      operator_session: { space: eid, person },
    },
    {
      entity: { eid: crypto.randomUUID() },
      entry: { session: helper, from: 'your parent session' },
      content: { body: 'Import the CSV in attachment 3f9a.' },
    },
    {
      entity: { eid: crypto.randomUUID() },
      entry: { session: helper },
      content: { body: 'Import the CSV' },
      using: { model },
    },
  ], { trusted: true })
  let { document } = await sided('owner', helper)
  let theirs = chatPath(space.slug)
  assert(document.querySelector('.Talk')!.classList.contains('Talk-zoomed'))
  // The bar is one line: the way back out, then the title after its pip.
  let bar = document.querySelector('.Frame_Bar')!
  let out = bar.querySelector('.Talk_Out')!
  assertEquals(
    [out.getAttribute('href'), out.getAttribute('aria-label')],
    [theirs, 'Back to your conversation'],
  )
  // Whose it is stands in the bar for the page's other views, put by while
  // the helper is zoomed in (pages.css).
  assertEquals(
    bar.querySelector('.Toolbar_Sub')?.closest('.Talk-zoomed') != null,
    true,
  )
  assertEquals(
    bar.querySelector('[data-title] .Dot')?.getAttribute('aria-label'),
    'Running',
  )
  assertEquals(document.querySelector('.Talk_Helper'), null)
  // The rest of its row is the aside's, which opens nowhere, and no contact
  // card: where it runs and its model by its label, in one line under its
  // standing, in view; the Helpers box folds it away.
  let aside = document.querySelector('[data-aside]')!
  let self = aside.querySelector('[data-self]')!
  assertEquals(
    self.querySelector('[data-runs]')?.textContent,
    'Sonnet 5.5',
  )
  assertEquals(self.querySelector('[data-fold]'), null)
  assertEquals(self.querySelector('a'), null)
  assertEquals(aside.querySelector('[data-reach]'), null)
  assertEquals(aside.hasAttribute('hidden'), false)
  assertEquals(
    document.querySelector('[data-aside-open]')?.getAttribute(
      'aria-description',
    ),
    'Running',
  )
  let listed = parseHTML(
    '<!doctype html><body><div data-aside><div data-happening></div></div></body>',
  ).document
  let mounted = mountAside(listed, { turn: null, helpers: [] })
  assert(contentsHidden(listed.querySelector('[data-helpers]')!))
  mounted.helper({
    session: helper,
    title: 'Import the CSV',
    step: '',
    since: new Date().toISOString(),
    standing: 'running',
    runs: 'Your machine',
    model: 'Sonnet 5.5',
  })
  assert(!contentsHidden(listed.querySelector('[data-helpers]')!))
  // Where it runs and its model share its status line, never a fold.
  assertEquals(listed.querySelector('[data-helping] [data-fold]'), null)
  assertEquals(
    listed.querySelector('[data-helping] [data-runs]')?.textContent,
    'Your machine · Sonnet 5.5',
  )
  // What it was asked shows open at the top, marked as the conversation's,
  // never inside a fold of its steps.
  let brief = document.querySelector('[data-conversation] [data-brief]')!
    .closest('.Transcript_Note')!
  assertEquals(brief.closest('details'), null)
  assertStringIncludes(brief.textContent!, 'attachment 3f9a')
  // Its row says how it stands, so the aside does not say a turn too.
  assertEquals(aside.querySelector('[data-turn]'), null)
  assertEquals(aside.textContent!.includes('Nothing running'), false)
  let to = document.querySelector('#ask .Composer_To')!
  assertStringIncludes(to.textContent!, 'To your conversation with')
  assertStringIncludes(to.textContent!, 'not this helper')
  assertEquals(to.querySelector('a')!.getAttribute('href'), theirs)
  assertStringIncludes(
    document.querySelector('#ask [name=say]')!.getAttribute('placeholder')!,
    'in your conversation',
  )
  // Their conversation is not zoomed and says nothing of where words go.
  let root = (await sided('owner')).document
  assertEquals(
    root.querySelector('.Talk_Out, [data-self], .Composer_To'),
    null,
  )
  assert(!root.querySelector('.Talk')!.classList.contains('Talk-zoomed'))
})

// Last, since it adds to the conversation every test above reads.
test('a chat in which the Operator changed an app opens with no app beside it', async () => {
  let call = crypto.randomUUID()
  await service.store.g.apply([{
    entity: { eid: call },
    entry: { session: task },
    call: { to: toolEid('app_deploy'), args: { app: 'app2' } },
  }, {
    entity: { eid: crypto.randomUUID() },
    entry: { session: task },
    result: { call },
    content: { body: '{"version":2}' },
  }], { trusted: true })
  let { document } = await sided('owner')
  assertEquals(document.querySelector('.Talk_App'), null)
  assertEquals(document.querySelector('#ask [name=app]'), null)
})

// Whichever conversation is open, what needs the person is counted once, on
// Updates from <Operator> in the side, where it is answered, and on the bar's
// Menu where the side is behind it; a person with no lists has no column
// beside the conversation (D-153799, The chair; T-1114).
test('what needs the person is counted once, in the side the settings pages share, and nothing stands beside a conversation with no lists', async () => {
  let needs = {
    eid: crypto.randomUUID(),
    needs: true,
    unread: true,
    at: new Date().toISOString(),
    words: 'Send the *notice* tonight?',
    choices: [
      { label: 'Tonight', description: 'Before the meeting.' },
      { label: 'Tomorrow', description: 'With the minutes.' },
    ],
    recommended: 'Tomorrow',
  }
  let BUILDER: Env['BUILDER'] = {
    idFromName: (name) => name,
    get: (name) => ({
      fetch: async (req: Request) => {
        let answer = await service.binding.get(name).fetch(req)
        if (new URL(req.url).pathname != '/api/query') return answer
        let rows = await answer.json() as Bundle[]
        return Response.json(rows.map((row) =>
          row.operatorReading
            ? {
              ...row,
              operatorReading: {
                ...row.operatorReading as object,
                updates: { needs: 1, waiting: 2 },
              },
            }
            : row
        ))
      },
    }),
  }
  for (let [open, app] of [['new'], ['new', 'app1']]) {
    let page = await chatPage(
      { ...p.env, BUILDER },
      space,
      who,
      open!,
      beside,
      app,
    )
    let { document } = parseHTML(await page.text())
    assertEquals(document.querySelector('.Talk_Lists'), null)
    assertEquals(document.querySelector(`#u-${needs.eid}`), null)
    // one bell: the side's, and Menu wearing its count on a phone, each
    // counted from the page graph's read (@yaks/dashboard/side-browser)
    countAcross(document, new Map([[space.slug, 2]]))
    assertEquals(
      [...document.querySelectorAll('.Badge:not([hidden], .Badge-quiet)')].map((
        b,
      ) => b.closest('.Frame_Menu') ? 'menu' : b.closest('#menu') && 'side'),
      // Updates in the side, that space in its selector, and Menu.
      ['side', 'side', 'menu'],
    )
    let menu = document.querySelector('.Frame_Bar .Frame_Menu')!
    // it reads as the desk's does (home_test.ts), with the count
    assertEquals([menu.getAttribute('href'), menu.textContent], [
      '#menu',
      'Menu2',
    ])
    assert(menu.querySelector('svg.Icon'), 'Menu wears the kit’s icon')
    // each layer opens and closes without a history entry (@yaks/ui/panes-browser)
    for (let sel of ['.Frame_Menu', '#menu .Sidebar_Close']) {
      assert(document.querySelector(sel)?.hasAttribute('data-pane'), sel)
    }
    assert(
      document.querySelector('script[src*="_overlays.js"]'),
      'the page loads its overlay behavior',
    )
    assert(
      document.querySelector('#menu.Sidebar .Sidebar_Close'),
      'the menu closes',
    )
    // the side folds as on the settings pages, back to this page, the
    // person's one conversation being the space's own address
    assertEquals(
      document.querySelector('#menu .Sidebar_Fold [name=back]')
        ?.getAttribute('value'),
      app ? aboutPath(space.slug, app) : chatPath(space.slug),
    )
    // The Updates count in the menu is what needs them and what is unread.
    assertEquals(
      document.querySelector('#menu .Sidebar_Count')?.textContent,
      '2',
    )
  }
})

// The page's Operator, recording what it is asked.
let asked = async () => {
  let paths: string[] = []
  let BUILDER: Env['BUILDER'] = {
    idFromName: (name) => name,
    get: (name) => ({
      fetch: async (req: Request) => {
        paths.push(new URL(req.url).pathname)
        return await service.binding.get(name).fetch(req)
      },
    }),
  }
  // A push key, so the page offers alerts and says what the icon counts.
  let PUSH_VAPID_KEY = JSON.stringify(await vapidKey())
  let page = await chatPage(
    { ...p.env, BUILDER, PUSH_VAPID_KEY },
    space,
    who,
    'new',
    beside,
  )
  let { document } = parseHTML(await page.text())
  return {
    paths,
    // what needs the person, on the installed page's icon
    needs: document.querySelector('[data-alerts-offer]')
      ?.getAttribute('data-badge'),
  }
}

test('a chat page asks its Operator once, for its conversation and Updates together', async () => {
  await service.store.g.apply([{
    entity: { eid: crypto.randomUUID() },
    task: {},
    doc: { title: 'Send the notices?' },
    decision: {
      question: 'Send the notices?',
      choices: [{ label: 'Send', description: 'Tonight' }],
      recommended: 'Send',
    },
    filed: { project: space.eid, assignee: person },
  }], { trusted: true })
  assertEquals(await asked(), { paths: ['/api/query'], needs: '1' })
})
