// A conversation with an Operator, as a page. What it opens on is read by its
// host (`ChatHost`), so any host with an Operator's store serves it.
import { workGlance } from './operator-aside.ts'
import { type Aside as Asided, type HelperLine } from '@yaks/session/now'
import { Mark } from '@yaks/session/ui'
import { type AlertsEnv, vapidOf } from './operator-alerting.ts'
import { column, type TalkPage, talkPage } from './talk-page.ts'
import { type UpdateCounts } from '@yaks/dashboard/offer-rows'
import { Aside, Glance } from './operator-aside.ts'
import { type HelperPage } from './operator-host.ts'
import { ActivityLists } from './operator-activity-view.ts'
import { type Space } from '@yaks/platform/directory-types'
import { type Who } from '@yaks/platform/caller'
import { type Listed, type Listing, waitsOf } from './operator-lists.ts'
import { type Beside } from './talk-side.ts'
import { type Clock, clock } from '@yaks/workerd/timing'
import { DOCUMENTS } from '@yaks/documents/documents'
import { createElement as h, type ReactNode as Node } from 'react'
import {
  Button,
  Empty,
  ErrorNotice,
  IconButton,
  Loading,
  Notice,
} from '@yaks/ui/parts'
import { publicKey } from '@yaks/push'
import { chatScript, type Follows } from './chat-script.ts'
import { icons } from '@yaks/dashboard/icons'
import { type Host, spaceHost, url } from '@yaks/platform/host'
import { chatPath, managePath, type MarkedApp } from '@yaks/platform/routes'
import { Ask, type Asking } from './operator-box.ts'
import { chatApp, threadChat } from './operator-replies.ts'
import { script } from '@yaks/site/document'
import { earlyDraftScript } from './operator-early-draft.ts'
import { liftScript } from './operator-box-lift.ts'
import {
  appCanvas,
  appQuestion,
  canvasAttrs,
  type CanvasRoot,
  type CanvasSlot,
} from './app-canvas-view.ts'
import { appRows } from '@yaks/dashboard/side-rows'
import { drawnRows } from '@yaks/dashboard/page-graph'
import { aboutPath } from '@yaks/dashboard/side-parts'
import { conversationSearch } from './operator-view.ts'
import { CONVERSATION } from './talk-views.ts'
import { asset } from '@yaks/platform/site-assets'
import { preloads } from '@yaks/site/sheets'
import { Ways as Reaching } from './operator-ways.ts'
import { ConnectedAgents } from '@yaks/connector/connected-activity-view'
import { SLUG } from '@yaks/platform/names'
import { keepCard } from '@yaks/dashboard/page-parts'
import { VoiceControls } from './operator-voice-view.ts'
import { caught } from '@yaks/workerd/defects'

/** The settings of a deployment the chat's page reads. */
export type ChatEnv = AlertsEnv & { OPERATOR_THREAD_SPACES?: string }

/** What a conversation's page opens on, as its store read it: `html` is the
 * conversation drawn, and an empty `title` says there is none. */
export type Conversation = {
  root: string
  task: string
  begun: string
  title: string
  html: string
  standing: string
  updates?: UpdateCounts
  aside?: Asided
  helper?: HelperPage
  record?: boolean
  activity?: Parameters<typeof ActivityLists>[0]['data']
}

/** What the host reads for the chat's page. */
export type ChatHost<E> = {
  /** the conversation `open` names, or the person's own where it is empty */
  conversation: (
    env: E,
    space: Space,
    who: Who,
    open: string,
    asked: {
      updates?: boolean
      activity?: boolean
      app?: string
      mentions?: string | null
      from?: number
    },
  ) => Promise<Conversation>
  /** the lists the person's own servers offer beside it */
  lists: (
    env: E,
    person: string | null | undefined,
    space: string,
  ) => Promise<Listing>
  /** whether the person is new here, how they are alerted, and whether they
   * put away the offer of alerts */
  standing: (
    env: E,
    person: string,
  ) => Promise<
    { newcomer: boolean; alerting: string | null; declined: boolean }
  >
}

/** What a chat page is asked for. */
export type Asked<E> = [
  env: E,
  space: Space,
  who: Who,
  open: string,
  side?: Beside | Promise<Beside>,
  chosen?: string | null,
  from?: number,
  c?: Clock,
  tab?: string | null,
  deferUpdates?: boolean,
]

/** The chat's page, whole; its frame alone; and both in one response. */
export type ChatPages<E> = {
  chatPage: (...asked: Asked<E>) => Promise<Response>
  chatFrame: (...asked: Asked<E>) => Promise<Response>
  openingChat: (
    ready: (() => void) | undefined,
    ...asked: Asked<E>
  ) => Promise<Response>
}

// What the message box takes: up to COUNT files at a time, and the kinds
// the Operator reads (@yaks/operator/operator-kept
// `fileText`, and Claude's own); a file of another kind is kept with the
// message, and the box says the Operator can't read it.
export let COUNT: number = 10

let READ = ['image/*', 'text/*', ...DOCUMENTS.map((d) => '.' + d)]
// The most a recording heard at once may be, a minute of Opus with room to
// spare, and the most a line said at once.

/**
 * Alerts on this device, offered in the conversation (alerts-browser.ts
 * `offer`) when the Operator starts work that will take a while, in one
 * small line over the box: one press allows this browser's notifications
 * and chooses them as how the person is alerted, and Not now (`declined`)
 * puts it away for good, saying where it went: the Alerts setting
 * (@yaks/notify/ui `AlertsCard`) stays one tap away. On an iPhone's browser the line says
 * to add the page to the Home Screen instead, since Apple pushes only to a
 * page opened from there. Every line is hidden until the script knows what
 * this device can do, whether it already brings alerts (`on`: notifications
 * are the person's choice) and that the work is long, and it shows only the
 * one that fits. `count` is how many things need them, which the installed
 * page's icon shows. Nothing is offered where yaks.app has no VAPID key
 * (`key`).
 */
export let alertsOffer = (
  at: string,
  key: string | null,
  on: boolean,
  count: number | null = null,
  declined = false,
): Node => {
  if (!key) return null
  let asked = (name: string, words: string, ...actions: Node[]) =>
    h(
      'div',
      { 'data-shows': name, hidden: true },
      h(
        'p',
        null,
        words,
        ' ',
        ...actions,
        h(
          Button,
          { type: 'button', mod: 'quiet', 'data-not-now': '' },
          'Not now',
        ),
      ),
      h(Notice, { 'data-status': '', role: 'status' }),
      h(ErrorNotice.Slot, null, h(ErrorNotice, null)),
    )
  return h(
    'div',
    {
      className: 'Talk_Alerts',
      'data-alerts-offer': '',
      'data-push': key,
      'data-at': at,
      'data-on': on ? '' : undefined,
      'data-badge': count ?? undefined,
    },
    declined ? null : [
      asked(
        'offer',
        'Get an alert when your Operator finishes?',
        h(
          Button,
          { type: 'button', mod: 'quiet', 'data-turn-on': '' },
          'Turn on alerts',
        ),
      ),
      asked(
        'install',
        'For an iPhone alert when your Operator finishes, tap Share, then Add to Home Screen, and open the Operator from there.',
      ),
      h(
        'p',
        { 'data-shows': 'on', hidden: true, role: 'status' },
        'Alerts are on. This device will get an alert when your Operator finishes the request.',
      ),
      h(
        'p',
        { 'data-shows': 'away', hidden: true, role: 'status' },
        'You can turn alerts on anytime in ',
        h('a', { href: `${at}#alerts` }, 'Settings'),
        '.',
      ),
    ],
  )
}

// The public half of yaks.app's VAPID key, which a browser subscribes with,
// or null when browser notifications are not switched on.
export let pushKey = (env: AlertsEnv): string | null => {
  let vapid = vapidOf(env)
  return vapid ? publicKey(vapid.key) : null
}

/** Which apps the page goes to as the Operator works on them, with none
 * open (D-146737): for a newcomer any it works on, since their space holds
 * only what it builds them; for anyone else one it starts while they watch
 * (app_new), never one that was there before (T-140509). Each is a frame's
 * list of them (operator-view.ts `frame`). The page goes there by its
 * address (`?app=`), which alone says what is open beside the chat. */
let following = (newcomer: boolean): Follows => newcomer ? 'worked' : 'started'

// What a new chat offers to start with, each a few words the box is filled
// with for the person to finish: an app made, one of theirs changed, a
// problem, and what the Operator can do.
let starts = (operator: string, apps: Beside['apps'] = []) =>
  [
    ['Make a new app', 'Make me an app for '],
    ...apps.slice(0, 1).map((a) => [
      `Change ${a.title || a.slug}`,
      `In ${a.title || a.slug}, `,
    ]),
    ['Something isn’t working', 'Something isn’t working: '],
    [`What can ${operator} do?`, 'What can you do for me?'],
  ].map(([label, say]) => h(Button, { type: 'button', 'data-say': say }, label))

// A helper's page is zoomed in from the conversation that started it. Its
// bar is one line: the way back out to that conversation, then the helper's
// title after the pip saying how it stands; the rest of its row (when it
// began or ended, what it came to, its model) is its aside's
// (@yaks/session/ui `Self`). The box's Stop stops it while it works, which
// that conversation hears as the person's own (@yaks/operator/operator-runtime `stop`).
let backOut = (parent: HelperPage['parent']) => {
  let label = `Back to ${parentName(parent)}`
  return h(IconButton, {
    href: parent.href,
    className: 'Talk_Out',
    mod: 'quiet',
    of: icons['arrow-left'],
    label,
    'aria-label': label,
  })
}

let helperTitle = (title: string, self?: HelperLine) =>
  self
    ? [
      h('span', { 'data-mark': '' }, h(Mark, { standing: self.standing })),
      ' ',
      title,
    ]
    : title

// The conversation a helper's page zooms out to.
let parentName = (parent: HelperPage['parent']) =>
  parent.asked ? `the helper “${parent.asked}”` : 'your conversation'

// What a chat says before anything is in it: what it is for, in a heading
// and a line.
let hello = (heading: string, said: string, plain?: string[]) =>
  h(
    Empty,
    {
      className: 'Talk_Hello',
      mod: 'welcome',
      'data-canvas-greeting': plain && JSON.stringify(plain),
    },
    h(Empty.Title, { mod: 'welcome' }, heading),
    h('p', null, said),
  )

export let askingAt = (
  env: Host,
  space: Space,
  here: string,
  app?: MarkedApp,
): Asking => ({
  at: managePath('operator', space.slug),
  here,
  operator: space.operator,
  ...(app && {
    app: {
      slug: app.slug,
      title: app.title,
      origin: chatApp(env, space.slug, app),
    },
  }),
  base: url(env),
  request: crypto.randomUUID(),
  count: COUNT,
  reads: READ,
  voice: true,
})

let askBox = (
  space: Space,
  who: Who,
  conversation: string,
  asking: Asking,
  place: string,
) => {
  let scope = `${space.eid}:${who.person}:${conversation}`
  return [
    h('div', {
      className: 'Talk_Ask',
      'data-key': scope,
      'data-ask': '',
      'data-early-draft': scope,
    }, h(Ask, { asking, place })),
    h('script', {
      dangerouslySetInnerHTML: {
        __html: `${earlyDraftScript()};${liftScript()}`,
      },
    }),
  ]
}

let canvasSlotAt = (
  env: Host,
  space: Space,
  person: string,
  here: string,
): CanvasSlot => ({
  here,
  at: `https://${spaceHost(env, space.slug)}`,
  operator: space.operator,
  person,
  space: space.eid,
})

// The app beside the chat as its view draws it (@yaks/operator/app-canvas-view):
// its head and live preview from the side's row of it, which the page carries,
// and what it is made of once the page graph's read of it is in.
let canvasOf = (
  env: Host,
  space: Space,
  person: string,
  beside: Beside,
  app: MarkedApp,
  tab?: string | null,
) => {
  let view: CanvasRoot = {
    at: `https://${spaceHost(env, space.slug)}`,
    operator: space.operator,
    app,
    tab,
    person,
    space: space.eid,
  }
  let rows = appRows(person, space.eid, beside.apps ?? [])
  return [
    appCanvas(view, undefined, canvasAttrs(view)),
    h('script', {
      type: 'application/json',
      'data-page-graph': '',
      dangerouslySetInnerHTML: { __html: drawnRows(person, rows) },
    }),
  ]
}

export let openingParts = (
  env: Host,
  space: Space,
  who: Who,
  open: string,
  beside: Beside,
  chosen?: string | null,
  from?: number,
  tab?: string | null,
  streaming = false,
): TalkPage => {
  let primary = open == 'new'
  let app = chosen ? beside.apps?.find((a) => a.slug == chosen) : undefined
  let chat = chatPath(space.slug, open)
  let here = app ? aboutPath(space.slug, app.slug, open, tab) : chat
  let query = new URLSearchParams({ conversation: '1' })
  if (app) query.set('app', app.slug)
  if (app && tab) query.set('tab', tab)
  if (from != null) query.set('from', String(from))
  let full = `${chat}?${query}`
  query.set('conversation', 'html')
  let plain = `${chat}?${query}`
  let aside = { turn: null, helpers: [] }
  let find = conversationSearch()
  return {
    // The person's one conversation is called the same before it is in.
    title: primary ? CONVERSATION : space.operator,
    status: 200,
    listed: [],
    current: [open],
    here,
    chat,
    column: true,
    search: find.search,
    main: [
      find.results,
      column(
        '',
        h(
          'div',
          {
            'data-operator-opening': full,
            'data-operator-stream': streaming ? '' : undefined,
            'data-operator-thread': primary ? undefined : '',
            'data-yak-loading-stage': 'unbound',
            'data-person': who.person,
            'data-space': space.eid,
          },
          h(
            Loading,
            { state: 'conversation', 'data-operator-loading': '' },
            'Loading conversation…',
          ),
          h('noscript', null, h('a', { href: plain }, 'Open conversation')),
        ),
      ),
      primary
        ? askBox(space, who, open, askingAt(env, space, here, app), '')
        : null,
    ],
    skip: primary
      ? ['#ask', 'Skip to the message box']
      : ['#content', 'Skip to content'],
    script: `<script type="module" async src="${
      asset(env, '_operator-opening.js')
    }"></script>${preloads(['_operator-opening.js'])}`,
    // The pane the conversation's page draws, as far as it is known before
    // the conversation is in: the ways to reach the Operator and the fold
    // of connected agents. What the read brings goes below them.
    aside: beside.ways && h(Aside, {
      aside,
      now: Date.now(),
      reach: h(Reaching, { space, ways: beside.ways, here }),
    }),
    activity: who.person && !who.visit ? h(ConnectedAgents, null) : undefined,
    app,
    canvasSlot: who.person
      ? canvasSlotAt(env, space, who.person, chat)
      : undefined,
    canvas: app && who.person
      ? canvasOf(env, space, who.person, beside, app, tab)
      : undefined,
  }
}

// Lists not in yet when a page is drawn: a page draws without them.
let LATER = Promise.resolve(null)

// The person's servers' lists, read from now and never holding a page back:
// `drawn` gives them where they are in by the time it is drawn, or null,
// which the browser reads after (`besides`). `listing` is how many lists
// there are and where their ids open.
let reading = <E>(host: ChatHost<E>, env: E, space: Space, who: Who) => {
  let listing = host.lists(env, who.person, space.eid)
  let read = listing.then((l) => l.size ? l.read() : [])
  return {
    listing,
    drawn: async (): Promise<Listed[] | null> => {
      if (!(await listing).size) return []
      let got = await Promise.race([read, LATER])
      // The page reads them again; this read's own failure is told there.
      if (!got) read.catch(() => {})
      return got
    },
  }
}

// What a chat draws, or where its address sends the person: the conversation
// as its page holds it.
let chatParts = async <E extends ChatEnv>(
  host: ChatHost<E>,
  env: E,
  space: Space,
  who: Who,
  open: string,
  side: Beside | Promise<Beside> = {},
  chosen?: string | null,
  from?: number,
  tab?: string | null,
  deferUpdates = false,
): Promise<Response | TalkPage> => {
  let at = managePath('operator', space.slug)
  let primary = open == 'new'
  // The space's address opens the person's one conversation, and a new chat
  // only until they have one (T-141349).
  // Their lists are read with every conversation, at once with it, and
  // never hold it back (`reading`).
  let lists = reading(host, env, space, who)
  let [talked, standing, { mentions }, beside] = await Promise.all([
    lists.listing.then((l) =>
      host.conversation(env, space, who, open == 'new' ? '' : open, {
        updates: !deferUpdates,
        activity: true,
        ...chosen && SLUG.test(chosen) ? { app: chosen } : {},
        mentions: l.mentions ?? null,
        ...from != null && Number.isFinite(from) ? { from } : {},
      })
    ),
    who.person ? host.standing(env, who.person) : undefined,
    lists.listing,
    side,
  ])
  let listed = await lists.drawn()
  let news = talked.updates ?? { waiting: 0, needs: 0 }
  // Their one conversation, as the store names it: what an empty `open` asks
  // for (operator-host.ts `conversationRead`).
  let root = talked.root
  // The person's one conversation is at the space's address, and its own
  // address sends them there, as links to it from before still do.
  if (open == root && talked.title) {
    let home = new URL(chatPath(space.slug), url(env))
    if (chosen) home.searchParams.set('app', chosen)
    if (chosen && tab) home.searchParams.set('tab', tab)
    if (from != null) home.searchParams.set('from', String(from))
    return new Response(null, {
      status: 303,
      headers: { location: home.pathname + home.search },
    })
  }
  if (open == 'new' && talked.title) open = root
  let fresh = open == 'new'
  let first = beside.name?.trim().split(/\s+/)[0]
  let follows = following(!!standing?.newcomer)
  let app = chosen ? beside.apps?.find((a) => a.slug == chosen) : undefined
  // This page's address, which the words written on it name.
  let shown = open == root ? 'new' : open
  let here = app
    ? aboutPath(space.slug, app.slug, shown, tab)
    : chatPath(space.slug, shown)
  let operator = space.operator
  let welcome: [string, string] = [
    `What can I do for you${first ? `, ${first}` : ''}?`,
    `Ask ${operator} to make an app, change one, or find something out. You can send a photo or a document too.`,
  ]
  let greeting = !fresh
    ? hello(
      'Conversation unavailable',
      `The conversation may have been removed. Find older chats in Manage, with ${operator}’s settings.`,
    )
    : app
    ? hello(
      appQuestion(app),
      `Ask ${operator} for a change and watch the app preview update beside the chat.`,
      welcome,
    )
    : hello(...welcome, welcome)
  let waysToStart = fresh && h(
    'div',
    { className: 'Talk_Starts', role: 'group', 'aria-label': 'Ways to start' },
    starts(operator, beside.apps),
  )
  // The box, where the page has one (operator-box.ts): on a helper's page
  // the words still go to the person's conversation. Each conversation keeps
  // its own draft.
  let boxed = fresh || !!talked.title
  let find = boxed ? conversationSearch() : null
  let chat = chatPath(space.slug, shown)
  let canvasSlot: CanvasSlot | undefined = who.person && boxed
    ? canvasSlotAt(env, space, who.person, chat)
    : undefined
  let asking: Asking = {
    ...askingAt(env, space, here, app),
    ...talked.record ? { thread: shown } : {},
    ...talked.helper ? { to: chatPath(space.slug) } : {},
    inline: fresh,
  }
  let place = 'operator:' + (talked.begun || open)
  let reach = !talked.helper && !!beside.ways
  let happening = talked.aside ?? { turn: null, helpers: [] }
  let work = talked.activity
    ? h(ActivityLists, {
      data: talked.activity,
      space: space.slug,
      reader: beside.name,
    })
    : null
  let agents = boxed && who.person && !who.visit && !talked.helper
    ? h(ConnectedAgents, null)
    : null
  let title = fresh ? CONVERSATION : talked.title || 'Conversation unavailable'
  let skip: [string, string] = fresh || talked.title
    ? ['#ask', 'Skip to the message box']
    : ['#content', 'Skip to content']
  return {
    // The chat is the Operator's, an app open beside it or not.
    title,
    ...talked.helper
      ? {
        back: backOut({
          ...talked.helper.parent,
          href: talked.helper.parent.eid == root
            ? chatPath(space.slug)
            : talked.helper.parent.href,
        }),
        heading: helperTitle(talked.title, talked.aside?.self),
      }
      : {},
    status: fresh || talked.title ? 200 : 404,
    current: [shown, talked.task],
    here,
    listed,
    column: true,
    skip,
    search: find?.search,
    main: [
      find?.results,
      // The conversation is drawn by the Builder object (operator-view.ts
      // `talk`).
      // Their address, which signs them in by a code and keeps the space,
      // its apps and this chat as theirs, back on this page (identity.ts
      // `landed`, @yaks/directory/newcomer `keep`).
      standing?.newcomer
        ? keepCard({
          title: 'Open this build on any device',
          says:
            "Add your email and we'll send you a sign-in code for this app and chat.",
          back: here,
          className: 'Talk_Keep',
        })
        : null,
      talked.html ? column(talked.html) : column('', greeting),
      // Pending until the chat script mounts the conversation, which marks
      // how far it came: a page whose script never starts says so and is
      // reported (@yaks/tracker's loading watch).
      h(Loading, {
        state: 'chat',
        quiet: true,
        'data-yak-loading-stage': 'drawn',
        'data-operator-mount': asking.request,
      }, 'Starting the conversation…'),
      fresh
        ? h('template', { 'data-talk-starts': '' }, app && waysToStart)
        : null,
      !app && waysToStart,
      fresh || talked.title
        ? alertsOffer(
          at,
          who.person ? pushKey(env) : null,
          standing?.alerting == 'push',
          waitsOf(listed ?? []) + news.needs,
          !!standing?.declined,
        )
        : null,
      boxed && !talked.helper ? h(VoiceControls, { operator }) : null,
      boxed ? askBox(space, who, shown, asking, place) : null,
    ],
    // What it is doing now and the helpers it set going, at the top of the
    // aside (operator-aside.ts), and below them the ways to reach it
    // (operator-ways.ts), but on a helper's page, which is about the helper;
    // and their summary on the bar's button to it.
    aside: talked.aside || beside.ways
      ? h(Aside, {
        aside: talked.aside ?? { turn: null, helpers: [] },
        now: Date.now(),
        reach: reach && h(Reaching, { space, ways: beside.ways!, here }),
      })
      : undefined,
    mark: h(Glance, { aside: happening }),
    asideDescription: workGlance(happening).label,
    // The fold its opening frame drew first, then what the conversation's
    // read brought, below it: nothing drawn at first moves.
    activity: work || agents ? [agents, work] : undefined,
    script: chatScript(
      (name) => asset(env, name),
      talked.aside ?? { turn: null, helpers: [] },
      at,
      who,
      space,
      open,
      root,
      boxed ? { asking, place } : null,
      follows,
      talked.standing,
      asking.request,
      mentions,
      primary,
      deferUpdates ? talked.task : undefined,
      threadChat(env.OPERATOR_THREAD_SPACES, space.eid),
      // Neither the person's conversation nor a session's own address: the
      // request a send opened the page at.
      !fresh && !!talked.title && open != root && open != talked.task,
    ),
    chat,
    app,
    canvasSlot,
    canvas: app && who.person
      ? canvasOf(env, space, who.person, beside, app, tab)
      : undefined,
  }
}

/** The chat's pages over what `host` reads. */
export let chatPages = <E extends ChatEnv>(host: ChatHost<E>): ChatPages<E> => {
  /**
   * One conversation with the Operator in its chat app, a page of its own
   * (@yaks/platform/routes `chatPath`): the product's side (`side`) with the person's chats
   * in it, newest first, behind the menu; the conversation filling the page,
   * what it is doing now under it; the box to write in at the foot, with Stop
   * while it works; and beside it the person's lists that do not wait on
   * them (./talk-beside.ts), whichever conversation is open. `open` is a task, a request no task has
   * taken yet, or `new`, which greets the person by name and over the box
   * offers a few ways to start, the box where it always sits.
   *
   * Beside it, the app the address names (`chosen`, the side's `aboutPath`),
   * of those the person may open, and no other: nothing stored opens one.
   * With none named, the page goes to the app the Operator starts as they
   * watch (`following`). A new chat
   * about an app asks what should change in it, and the words sent say which
   * page and app are open (operator-view.ts `onPage`). With `from`, it draws
   * its entries past that seq too, so a link to an old entry (`#row-<entry>`,
   * @yaks/dashboard/update-cards `chatAt`) finds it on the page.
   */
  let chatPage = async (
    env: E,
    space: Space,
    who: Who,
    open: string,
    side: Beside | Promise<Beside> = {},
    chosen?: string | null,
    from?: number,
    c: Clock = clock(),
    tab?: string | null,
    deferUpdates = false,
  ) => {
    let [chat, beside] = await Promise.all([
      chatParts(
        host,
        env,
        space,
        who,
        open,
        side,
        chosen,
        from,
        tab,
        deferUpdates,
      ),
      side,
    ])
    if (chat instanceof Response) return chat
    return c.measure('render', () => talkPage(env, space, who, beside, chat))
  }

  let openingFrame = async (
    [env, space, who, open, side, chosen, from, c, tab]: Asked<E>,
    contents?: Promise<string>,
  ) => {
    let beside = await side ?? {}
    return (c ?? clock()).measure('render', () =>
      talkPage(
        env,
        space,
        who,
        beside,
        openingParts(
          env,
          space,
          who,
          open,
          beside,
          chosen,
          from,
          tab,
          !!contents,
        ),
        [],
        contents ? { contents } : undefined,
      ))
  }

  // The chat's frame alone, its conversation read once it is drawn.
  let chatFrame = (...args: Asked<E>) => openingFrame(args)

  /** The main chat's frame and conversation in one response, with the frame
   * first so the browser can draw it and start loading the chat's modules. */
  let openingChat = (
    ready: (() => void) | undefined,
    ...args: Asked<E>
  ) => {
    let [env, space, who, open, side, chosen, from, c, tab] = args
    let later = chatPage(
      env,
      space,
      who,
      open,
      side,
      chosen,
      from,
      c,
      tab,
      true,
    )
      .then(async (res) => {
        if (!res.ok) {
          await res.body?.cancel()
          return ''
        }
        let html = await res.text()
        ready?.()
        return `<script type="application/json" data-operator-answer>${
          script(html)
        }</script>`
      }).catch((error) => {
        caught(error, {
          request: 'Operator conversation open',
          space: space.eid,
        })
        return ''
      })
    return openingFrame(args, later)
  }

  return { chatPage, chatFrame, openingChat }
}
