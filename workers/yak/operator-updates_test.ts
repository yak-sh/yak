// A person's Updates from their space's Operator (@yaks/operator/operator-updates): what
// it asks them, what it tells the space, a choice or words sent back into
// their conversation, and what each has read.
import { receive } from '@yaks/operator/operator-receive'
import { clock as testClock, test } from '@yaks/testing'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import type { Item, Request } from '@yaks/model'
import { decisionWords } from '@yaks/operator/operator-decisions'
import { link } from '@yaks/edge'
import { breakTask } from '@yaks/operator/task-rows'
import { inputOf } from '@yaks/session/intake'
import type { Bundle, Comp } from '@yaks/graph'
import { within as tracked } from '@yaks/workerd/defects'
import { directoryOf } from './directory.ts'
import { platform } from './testing.ts'
import {
  updatesAsked,
  updatesFound,
  updatesRead,
  updatesRow,
} from '@yaks/dashboard/updates-read'
import { UPDATE_WAITING, waitingFrom } from '@yaks/dashboard/update-waiting'
import { actedOf, type Acting, updateAct } from '@yaks/dashboard/updates-act'
import { storeApply } from './build-door.ts'
import { asking } from '@yaks/operator/testing-conversations'
import {
  callable,
  operatorModel,
  overheard,
} from '@yaks/operator/operator-in-memory'
import { rootOf } from '@yaks/operator/operator-root'
import { line } from '@yaks/query'
import { entryAt, notification } from '@yaks/operator/operator-updates'
import { type Update } from '@yaks/dashboard/offer-rows'
import { hostedOperatorService, updating } from './testing.ts'
import { parseHTML } from 'linkedom'
import { allUpdatesPage, chatPage, updatesPage } from './operator-page.ts'
import {
  ARCHIVE_WAIT,
  updatesAnswer,
  updatesApply,
} from '@yaks/dashboard/updates-across'
import { chatAt } from '@yaks/dashboard/update-cards'
import { shownAnswer, updatesDesk } from './updates.ts'
import { clock } from '@yaks/workerd/timing'
import { attachmentKey } from '@yaks/serving/space-file'
import { chatPath, spaced, talkPath } from '@yaks/platform/routes'
import { present } from './whereabouts.ts'
import { CONTENT_CHAT } from '@yaks/operator/operator-panel'

let operatorService = await hostedOperatorService()

let p = platform('operator-updates')
let [ada, bo, eid, hall] = [0, 1, 2, 3].map(() => crypto.randomUUID())
await directoryOf(p.env.STORE).apply({
  entities: [
    ...[[ada, 'Ada'], [bo, 'Bo']].flatMap(([person, title]) => [
      { entity: { eid: person }, person: {}, doc: { title } },
      {
        entity: { eid: crypto.randomUUID() },
        member: { person, space: eid, role: 'owner' },
      },
    ]),
    { entity: { eid }, space: { slug: 'club', store: 'club' } },
  ],
}, { 'x-yak-person': ada, 'x-yak-role': 'owner' })

let call = (name: string, args: unknown): Item[] => [{
  kind: 'call',
  id: crypto.randomUUID(),
  name,
  args: JSON.stringify(args),
}]
let said = (text: string): Item[] => [{ kind: 'assistant', text }]
let script: (Item[] | (() => Promise<Item[]>))[] = [
  call('decision_new', {
    question: 'Text reminders for Book club?',
    choices: [
      { label: 'Allow', description: 'About $2 a month' },
      { label: 'Not now', description: 'No texts' },
    ],
    recommended: 'Allow',
  }),
  said('I asked you in your Updates.'),
]
let asked: string[] = []
// The tools each ask was offered, those deferred named in tool_load's list.
let tooled: string[][] = []
// Set, the next ask fails as a provider's outage does.
let failing = false
let answering: ((req: Request) => Promise<Item[]>) | undefined
let service = operatorService(
  p.env,
  { person: ada, role: 'owner', space: eid },
  {
    ...operatorModel(async (req) => {
      asked.push(JSON.stringify(req.items))
      tooled.push(callable(req))
      if (failing) {
        failing = false
        return Promise.reject(new Error('provider: 529 overloaded'))
      }
      let next = answering
        ? await answering(req)
        : script.shift() ?? said('Done.')
      return {
        id: crypto.randomUUID(),
        model: req.model,
        items: typeof next == 'function' ? await next() : next,
        cost: 0.001,
      }
    }),
  },
)
p.env.BUILDER = service.binding
let { store } = service
let as = (person: string) => ({ person, space: eid })
let read = async (person: string) =>
  await updating(store, as(person), {}) as {
    updates: Update[]
    waiting: number
  }
let decide = (eid: string, choice: string) =>
  updating(store, { ...as(ada), role: 'owner' }, { choose: eid, choice })
let words = async (person: string) =>
  (await read(person)).updates.map((u) => [u.needs, u.words, u.unread])

// Where Ada is: on her Operator's page, watching each answer arrive, until
// a test says she left (whereabouts.ts).
let where = (state: 'here' | 'background' | 'away') =>
  present(p.env, { person: ada, channel: 'operator', place: eid, state })
await where('here')

await receive(
  store,
  { space: eid, person: ada, channel: 'chat' },
  'Remind people',
)
await service.drain()

test('what the Operator asks reaches only the person it works for, with its choices', async () => {
  let [question] = (await read(ada)).updates
  assertEquals(question.needs, true)
  assertEquals(question.words, 'Text reminders for Book club?')
  assertEquals(question.choices?.map((c) => c.label), ['Allow', 'Not now'])
  assertEquals(question.recommended, 'Allow')
  assertEquals(await words(bo), [])
})

test('what the space is told reaches everyone in it but whoever did it', async () => {
  // Each as it happens: a batch is written by one hand.
  for (
    let told of [
      { to: eid, words: 'Bo joined Book club.', by: bo, id: 'j' },
      { to: eid, words: 'Bo joined Book club.', by: bo, id: 'j' },
      { to: bo, words: 'Just for Bo.' },
    ]
  ) await store.g.apply([notification(told)], { trusted: true })
  assertEquals((await words(ada)).slice(1), [
    [false, 'Bo joined Book club.', true],
  ])
  assertEquals(await words(bo), [[false, 'Just for Bo.', true]])
})

test('reading one counts it read, and nobody reads another’s', async () => {
  let [, joined] = (await read(ada)).updates
  let before = (await read(ada)).waiting
  await updating(store, as(ada), { open: joined.eid })
  assertEquals((await read(ada)).waiting, before - 1)
  let [question] = (await read(ada)).updates
  await assertRejects(
    () => updating(store, as(bo), { open: question.eid }),
    'not in your Updates',
  )
})

test('a generic answer to a question goes on in the conversation', async () => {
  let [question] = (await read(ada)).updates
  // The message the question came from is not its answer's.
  let [source] = await store.g.read(line`.entry&.created.by=${ada}&.limit=1`)
  await store.g.apply([link(question.eid, 'cites', source.entity.eid)], {
    trusted: true,
  })
  script.push(said('I set up the reminders.'))
  await decide(question.eid, 'Allow')
  await service.drain()
  let [row] = await store.g.get([question.eid])
  assertEquals((row.decided as { choice: string }).choice, 'Allow')
  assertEquals((await read(ada)).updates.some((u) => u.needs), false)
  assertStringIncludes(
    asked.at(-1)!,
    'The person answered your question “Text reminders for Book club?”',
  )
  let request = decisionWords(question.eid)
  let [kept] = await store.g.get([inputOf(request)])
  assertEquals((kept.intake as Comp).item, question.eid)
  // Its reply stays in the chat.
  assertEquals(
    (await read(ada)).updates.some((u) => u.words == 'I set up the reminders.'),
    false,
  )
})

test('words sent about an update reach the Operator with it', async () => {
  let joined = (await read(ada)).updates.find((u) =>
    u.words == 'Bo joined Book club.'
  )!
  await updating(store, as(ada), { reply: joined.eid, say: 'Welcome Bo!' })
  await service.drain()
  assertStringIncludes(
    asked.at(-1)!,
    'replying to your update “Bo joined Book club.”',
  )
  assertStringIncludes(asked.at(-1)!, 'Welcome Bo!')
  await assertRejects(
    () => updating(store, as(ada), { reply: joined.eid, say: ' ' }),
    'Say something',
  )
})

let FIXING = {
  app_files: true,
  app_deploy: true,
  app_errors: true,
  notification_send: true,
  subscription_cancel: true,
  task_update: true,
  mail_send: false,
  graph_apply: false,
  code_mode: false,
  memory_save: false,
}

test('a repair asks for help in Updates without exposing its report or linking the repair chat', async () => {
  let subscription = crypto.randomUUID(), app = crypto.randomUUID()
  await store.g.apply([{
    entity: { eid: subscription },
    wake: { for: ada },
    watch: { query: '.doc' },
  }], { trusted: true })
  script.push(
    call('tool_load', { names: ['code_mode', 'subscription_cancel'] }),
    call('subscription_cancel', { subscription }),
    call('notification_send', {
      subject: 'Recipes needs your help',
      text: 'Please reconnect your printer so I can finish fixing Recipes.',
    }),
    call('task_update', { status: 'done' }),
    said('Fixed print.ts; app_deploy answered 200.'),
  )
  await receive(store, {
    space: eid,
    person: ada,
    channel: 'error',
    app,
  }, 'Fix this error in recipes')
  await service.drain()
  // Its words may be a visitor's: it changes and releases the app that
  // broke, and nothing that takes the space's data past its person.
  let offered = tooled[asked.findLastIndex((a) => a.includes('Fix this'))]
  for (let [tool, held] of Object.entries(FIXING)) {
    assertEquals(offered.includes(tool), held, tool)
  }
  assertStringIncludes(
    asked.at(-1)!,
    "code_mode is not held in this turn: this turn answers words that are not the person's own",
  )
  assertEquals(
    (await store.g.get([subscription])).some((row) =>
      row.watch && !row.tombstone
    ),
    false,
  )
  // It closes the app's break task, the one task it can update.
  let [task] = await store.g.get([breakTask(app)])
  assertEquals((task?.task as { status?: string } | undefined)?.status, 'done')
  // Older versions also wrote the entire report into Updates.
  let request = crypto.randomUUID()
  await store.g.apply([
    {
      entity: { eid: request },
      operator_request: { space: eid, person: ada, channel: 'error', app },
    },
    notification({
      to: ada,
      words: 'print.ts:32 Error: connection refused',
      id: request,
    }),
  ], { trusted: true })
  let all = (await read(ada)).updates
  let help = all.find((u) => u.subject == 'Recipes needs your help')!
  assertEquals(
    help.words,
    'Please reconnect your printer so I can finish fixing Recipes.',
  )
  assertEquals(help.about, app)
  assertEquals(chatAt({ slug: 'club' }, help), chatPath('club'))
  let [kept] = await store.g.get([help.eid])
  let [wrote] = await store.g.get([String((kept.notification as Comp).from)])
  assertEquals((wrote.call as Comp).name, 'notification_send')
  assertEquals(JSON.stringify(all).includes('print.ts'), false)
  assertEquals(await words(bo), [[false, 'Just for Bo.', true]])
})

test('the Updates page shows what needs the person, counts it in the side, and answers in place', async () => {
  await store.g.apply([{
    entity: { eid: 'ask' },
    task: {},
    doc: { title: 'Send the invitations?' },
    decision: {
      question: 'Send the invitations?',
      choices: [
        { label: 'Not yet', description: 'Keep them' },
        { label: 'Send', description: 'To all twelve' },
      ],
      recommended: 'Send',
    },
    filed: { project: eid, assignee: ada },
  }], { trusted: true })
  let space = (await directoryOf(p.env.STORE).at(eid))!
  let who = { person: ada, role: 'owner' as const, space: eid }
  let page = async (r: Promise<Response>) =>
    parseHTML(await (await r).text()).document
  let fresh = await page(chatPage(p.env, space, who, 'new'))
  let buttons = (d: Document) =>
    [...d.querySelectorAll(
      '.Update-needs button[name=choice]:not([role=menuitem])',
    )]
      .map((b) => b.textContent)
  // A chat counts what needs them in the side, and answers it in Updates.
  assertEquals(buttons(fresh), [])
  // The side's Updates wears the space's one unread mark, counted in the
  // browser from the page graph (@yaks/dashboard/side-browser).
  let mark = (d: Document) =>
    d.querySelector('.Sidebar_Count')?.getAttribute('data-across')
  assertEquals(mark(fresh), space.slug)
  // What waits on them: the question, and anything unread from a chat they
  // have not opened since.
  assertEquals((await read(ada)).waiting >= 1, true)
  let updates = await page(updatesPage(p.env, space, who))
  assertEquals(buttons(updates), ['Send', 'Not yet'])
  // with no visits to tell of, there is no day to say
  assertEquals(updates.querySelector('.Update-day'), null)
  assertStringIncludes(
    updates.querySelector('.Updates')!.textContent!,
    'Bo joined Book club.',
  )
  // Reading them reads them: only what needs Ada is counted now.
  assertEquals(mark(await page(updatesPage(p.env, space, who))), space.slug)
  assertEquals((await read(ada)).waiting, 1)
  let sent = await updatesAnswer(
    updatesDesk(p.env),
    new Request('https://yaks.app' + talkPath('updates', 'club'), {
      method: 'POST',
      body: new URLSearchParams({ choose: 'ask', choice: 'Send', id: 'r1' }),
    }),
    space,
    who,
  )
  assertEquals(sent.status, 303)
  assertEquals(sent.headers.get('location'), talkPath('updates', 'club'))
  assertEquals(buttons(await page(updatesPage(p.env, space, who))), [])
  script.push(said('The invitations are sent.'))
  await service.drain()
})

test('"Other" answers a question in the person\'s own words, which the Operator reads as the answer', async () => {
  await store.g.apply([{
    entity: { eid: 'when' },
    task: {},
    doc: { title: 'When should it meet?' },
    decision: {
      question: 'When should it meet?',
      choices: [{ label: 'Mondays', description: 'After work' }],
    },
    filed: { project: eid, assignee: ada },
  }], { trusted: true })
  let space = (await directoryOf(p.env.STORE).at(eid))!
  let who = { person: ada, role: 'owner' as const, space: eid }
  let page = parseHTML(await (await updatesPage(p.env, space, who)).text())
    .document
  let other = page.querySelector('#u-when .Update_Other')!
  assertEquals(other.querySelector('summary')?.textContent, 'Other')
  assertEquals(
    other.querySelector('input[name=choose]')?.getAttribute('value'),
    'when',
  )
  assertEquals(
    other.querySelector('textarea[name=choice]')?.getAttribute('placeholder'),
    'Your own answer…',
  )
  let sent = await updatesAnswer(
    updatesDesk(p.env),
    new Request('https://yaks.app' + talkPath('updates', 'club'), {
      method: 'POST',
      body: new URLSearchParams({
        choose: 'when',
        choice: 'Only on Sundays',
        id: 'r2',
      }),
    }),
    space,
    who,
  )
  assertEquals(sent.status, 303)
  script.push(said('We will meet on Sundays.'))
  await service.drain()
  let [row] = await store.g.get(['when'])
  assertEquals((row.decided as { choice: string }).choice, 'Only on Sundays')
  assertEquals((row.decided as { by: string }).by, ada)
  assertStringIncludes(
    asked.at(-1)!,
    'The person answered your question “When should it meet?”',
  )
  assertStringIncludes(
    asked.at(-1)!,
    'Answer: Only on Sundays',
  )
})

test('a question with no choices asks for their words, in a box already open', async () => {
  await store.g.apply([{
    entity: { eid: 'subject' },
    task: {},
    doc: { title: 'What should the subject say?' },
    decision: { question: 'What should the subject say?' },
    filed: { project: eid, assignee: ada },
  }], { trusted: true })
  let space = (await directoryOf(p.env.STORE).at(eid))!
  let who = { person: ada, role: 'owner' as const, space: eid }
  let card = parseHTML(await (await updatesPage(p.env, space, who)).text())
    .document.querySelector('#u-subject')!
  assertEquals(card.querySelector('.Update_Other'), null)
  assertEquals(
    card.querySelector('form:has(textarea[name=choice]) input[name=choose]')
      ?.getAttribute('value'),
    'subject',
  )
  await store.g.apply([{ entity: { eid: 'subject' }, $delete: true }], {
    trusted: true,
  })
})

test('a choice shows a picture, prose or a draft, and only its asker reads the picture', async () => {
  let png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])
  let sha = 'ab'.repeat(32)
  let app = crypto.randomUUID()
  await p.env.BLOBS.put(attachmentKey({ store: 'club' }, sha), png)
  await store.g.apply([{
    entity: { eid: 'plan' },
    doc: { title: 'The plan', body: 'Meet *monthly*' },
  }], { trusted: true })
  script.push(
    ...[
      call('decision_new', {
        question: 'Which cover?',
        choices: [
          { label: 'Warm', description: 'Orange', shows: sha },
          { label: 'Plain', description: 'In words', shows: 'plan' },
          { label: 'Live', description: 'The app', shows: app },
        ],
        recommended: 'Warm',
      }),
      said('Asked.'),
    ],
  )
  await receive(store, { space: eid, person: ada, channel: 'chat' }, 'Cover')
  await service.drain()
  let cover = (await read(ada)).updates.find((u) => u.words == 'Which cover?')!
  assertEquals(cover.shown, [
    {
      choice: 'Warm',
      eid: sha,
      artifact: { address: sha, media_type: 'image/png' },
    },
    {
      choice: 'Plain',
      eid: 'plan',
      doc: { title: 'The plan', body: 'Meet *monthly*' },
    },
    { choice: 'Live', eid: app },
  ])
  let space = (await directoryOf(p.env.STORE).at(eid))!
  let who = { person: ada, role: 'owner' as const, space: eid }
  let page = parseHTML(await (await updatesPage(p.env, space, who)).text())
    .document
  let card = page.querySelector(`#u-${cover.eid}`)!
  let src = card.querySelector('.Update_Picture')!.getAttribute('src')!
  assertStringIncludes(src, `?shown=${cover.eid}&eid=${sha}`)
  assertEquals(card.querySelector('.Update_Prose em')?.textContent, 'monthly')
  assertStringIncludes(
    card.querySelector('.Update_Draft iframe')!.getAttribute('src')!,
    `?draft=${app}`,
  )
  assertEquals(
    [...card.querySelectorAll('button[name=choice]:not([role=menuitem])')].map((
      b,
    ) => b.textContent),
    ['Warm', 'Plain', 'Live'],
  )
  let get = (query: string) =>
    shownAnswer(
      new Request(`https://yaks.app${talkPath('updates', 'club')}?${query}`),
      p.env,
      space,
      who,
    )
  let picture = (await get(`shown=${cover.eid}&eid=${sha}`))!
  assertEquals(picture.headers.get('content-type'), 'image/png')
  assertEquals(new Uint8Array(await picture.arrayBuffer()), png)
  await assertRejects(
    () => updating(store, as(bo), { shown: cover.eid, eid: sha }),
    'not in your Updates',
  )
  let file = async (person: string, shows: string) =>
    updatesFound(
      await asking(store, as(person))(
        updatesRead({ space: eid, shown: cover.eid, eid: shows }),
      ) as Bundle[],
    )?.file
  assertEquals(await file(ada, sha), { address: sha, media_type: 'image/png' })
  assertEquals(await file(ada, 'plan'), undefined)
  assertEquals(await file(bo, sha), undefined)
  assertEquals((await get(`shown=${cover.eid}&eid=plan`))!.status, 404)
  assertEquals((await get(`draft=${app}`))!.status, 404)
  assertEquals(await get('other=1'), undefined)
})

// Whether an update's "See the chat" opens a page holding the line its
// address names, followed as a browser follows it: through a redirect, its
// fragment kept.
let lands = async (u: Update) => {
  let space = (await directoryOf(p.env.STORE).at(eid))!
  let who = { person: ada, role: 'owner' as const, space: eid }
  let href = new URL(chatAt(space, u), 'https://yaks.app')
  let page = async (at: URL): Promise<Response> => {
    let from = at.searchParams.get('from')
    let route = spaced(at.pathname)
    let answer = await chatPage(
      p.env,
      space,
      who,
      route && 'open' in route && route.open || 'new',
      {},
      null,
      from == null ? undefined : Number(from),
    )
    let to = answer.headers.get('location')
    return to ? page(new URL(to, at)) : answer
  }
  let d = parseHTML(await (await page(href)).text()).document
  return !!d.getElementById(href.hash.slice(1))
}

// The page's notices, as each card draws them.
let cards = async (dismissed = false) => {
  let space = (await directoryOf(p.env.STORE).at(eid))!
  let who = { person: ada, role: 'owner' as const, space: eid }
  let d = parseHTML(
    await (await updatesPage(p.env, space, who, {}, { archived: dismissed }))
      .text(),
  ).document
  return [...d.querySelectorAll('.Update:not(.Update-needs)')].map((c) => ({
    subject: c.querySelector('.Card_Title')?.textContent,
    words: c.querySelector('.Update_Words')?.textContent?.trim(),
    links: [...c.querySelectorAll('.Update_Meta a')].map((a) => a.textContent),
    dismiss: !!c.querySelector('input[name=dismiss]'),
  }))
}

test('Updates hold only what was written to the person: no task state and no run report', async () => {
  let report = crypto.randomUUID()
  await store.g.apply([
    {
      entity: { eid: report },
      operator_request: { space: eid, person: ada, channel: 'wake' },
      doc: { body: 'Check the club' },
    },
    {
      entity: { eid: crypto.randomUUID() },
      task: {},
      doc: { title: 'Rename the club' },
      filed: { project: eid },
      completed: { at: new Date().toISOString() },
    },
    // A run's last words, as they were once written into Updates.
    notification({ to: ada, words: 'Ran graph_query; 3 rows.', id: report }),
  ], { trusted: true })
  // A scheduled run's outcome, as it was once written into Updates.
  let ran = crypto.randomUUID()
  await store.g.apply([
    { entity: { eid: ran }, occurrence: { at: new Date().toISOString() } },
    notification({ to: ada, words: 'graph_query: 3 rows', about: ran }),
  ], { trusted: true })
  let all = (await read(ada)).updates.map((u) => u.words)
  assertEquals(all.some((w) => /Rename|graph_query|Done/.test(w)), false)
})

test('an old notice with only its run opens that run at the entry written last before it', async () => {
  let root = rootOf(eid, ada)
  let old = crypto.randomUUID()
  await store.g.apply([{
    entity: { eid: old },
    notification: { to: ada },
    doc: { body: 'Recipes prints again.' },
    $actor: { by: eid, via: root },
  }], { trusted: true })
  let told = (await read(ada)).updates.find((u) => u.eid == old)!
  assertEquals(told.from?.chat, root)
  assertEquals(typeof told.from?.entry, 'string')
  assertEquals(await lands(told), true)
})

test("an old app's word, which names no run, opens the person's conversation at the line written beside it", async () => {
  let root = rootOf(eid, ada)
  let [last] = await store.g.read(
    line`.entry.session=${root}&.order=-entry.seq&.limit=1&*`,
  )
  let seq = Number((last.entry as { seq: number }).seq) + 1
  let words = 'The app club says: dues are due.'
  // As @yaks/operator/app-operator once wrote one: the notice and its line in one write.
  await store.g.apply([
    notification({ to: ada, words, by: eid, id: crypto.randomUUID() }),
    {
      entity: { eid: crypto.randomUUID() },
      entry: { session: root, seq },
      content: { body: `An app's code reported this: ${words}` },
      notice: {},
      system: {},
      $actor: { by: eid, via: root },
    },
  ], { trusted: true })
  let word = (await read(ada)).updates.find((u) => u.words == words)!
  assertEquals(word.from?.chat, root)
  assertEquals(await lands(word), true)
})

test('a run whose entries start far along is searched to the entry before its notice', async () => {
  let run = crypto.randomUUID()
  let tick = () => new Promise((r) => setTimeout(r, 2))
  let line = (seq: number) => ({
    entity: { eid: crypto.randomUUID() },
    entry: { session: run, seq },
    content: { body: `line ${seq}` },
    notice: {},
    $actor: { by: eid, via: run },
  })
  let lines = [line(250), line(251), line(252)]
  let words = 'Line 251 done.'
  for (
    let rows of [
      [{ entity: { eid: run }, session: {} }, lines[0]],
      [lines[1]],
      [notification({ to: ada, words, by: eid, via: run })],
      [lines[2]],
    ]
  ) {
    await store.g.apply(rows, { trusted: true })
    await tick()
  }
  let told = (await read(ada)).updates.find((u) => u.words == words)!
  assertEquals(told.from?.entry, lines[1].entity.eid)
})

test('the entry before a time is found in few reads, whatever gaps its seqs skip', async () => {
  // Entry `seq` is written at minute `seq`; the answer is the last one
  // written at or before minute `at`.
  let seek = async (seqs: number[], at: number) => {
    let reads = 0
    let time = (m: number) => new Date(m * 60_000).toISOString()
    let newest = (seq: number) => {
      if (++reads > 64) throw new Error('the search did not end')
      let s = seqs.filter((n) => n <= seq).at(-1)
      return Promise.resolve(
        s == undefined ? undefined : {
          entity: { eid: String(s) },
          entry: { seq: s },
          created: { at: time(s) },
        },
      )
    }
    return (await entryAt(newest, time(at)))?.entity.eid
  }
  let gapped = [5, 6, 7, 900, 901, 5000]
  assertEquals(await seek(gapped, 7), '7')
  assertEquals(await seek(gapped, 899), '7')
  assertEquals(await seek(gapped, 900), '900')
  assertEquals(await seek(gapped, 4999), '901')
  assertEquals(await seek(gapped, 9999), '5000')
  assertEquals(await seek(gapped, 4), undefined)
  assertEquals(await seek([250, 251, 252], 251), '251')
  assertEquals(await seek([], 1), undefined)
})

test("every notice links to the conversation it came from, the person's own where it names none", async () => {
  let all = await cards()
  assertEquals(all.length > 0, true)
  for (let card of all) {
    assertEquals(card.links.includes('See the chat'), true, card.words)
  }
})

test('a dismissed notice leaves the page and its count, shows under what was dismissed, and a question cannot be', async () => {
  let notice = (await read(ada)).updates
    .find((u) => u.subject == 'Recipes needs your help')!
  let before = (await read(ada)).waiting
  await updating(store, as(ada), { dismiss: notice.eid })
  let after = await read(ada)
  assertEquals(after.updates.some((u) => u.eid == notice.eid), false)
  assertEquals(after.waiting, before - +notice.unread)
  let put = await updating(store, as(ada), { dismissed: true }) as {
    updates: Update[]
  }
  assertEquals(put.updates.map((u) => [u.eid, u.dismissed]), [
    [notice.eid, true],
  ])
  let [kept] = await store.g.get([notice.eid])
  let [attention] = await store.g.read(
    line`.subscription.actor=${ada}&.subscription.target=${notice.eid}&.archived&*`,
  )
  assertEquals((kept.doc as Comp).body, notice.words)
  assertEquals((attention.archived as Comp).by, ada)
  assertEquals((await cards(true)).map((c) => [c.subject, c.dismiss]), [
    ['Recipes needs your help', false],
  ])
  assertEquals((await cards()).every((c) => c.dismiss), true)
  await store.g.apply([{
    entity: { eid: 'ask-later' },
    task: {},
    decision: { question: 'Keep it?', choices: [] },
    filed: { project: eid, assignee: ada },
  }], { trusted: true })
  await assertRejects(
    () => updating(store, as(ada), { dismiss: 'ask-later' }),
    'leaves once you answer',
  )
  await assertRejects(
    () => updating(store, as(bo), { dismiss: notice.eid }),
    'not in your Updates',
  )
})

test('search finds older notices in either list beyond the inbox’s display limit', async () => {
  let old = notification({ to: bo, words: 'Mapping the old footpath' })
  let put = notification({ to: bo, words: 'Repairing the old footpath' })
  let newer = Array.from(
    { length: 50 },
    (_, i) => notification({ to: bo, words: `Newer notice ${i}` }),
  )
  await store.g.apply([old, put], {
    now: '2025-01-01T00:00:00.000Z',
    trusted: true,
  })
  await updating(store, as(bo), { dismiss: put.entity.eid })
  await store.g.apply(newer, {
    now: '2025-01-02T00:00:00.000Z',
    trusted: true,
  })
  assertEquals(
    (await read(bo)).updates.some((u) => u.eid == old.entity.eid),
    false,
  )
  let found = await updating(store, as(bo), { q: 'old footpath' }) as {
    updates: Update[]
  }
  assertEquals(
    Object.fromEntries(found.updates.map((u) => [u.eid, u.dismissed])),
    { [old.entity.eid]: false, [put.entity.eid]: true },
  )
})

// What each page asks of the Operator's Updates, reads and acts alike.
let askedBy = async (page: () => Promise<Response>) => {
  let binding = p.env.BUILDER
  let asked: unknown[] = []
  p.env.BUILDER = {
    ...binding,
    get: (name) => {
      let stub = binding.get(name)
      return {
        fetch: async (req: globalThis.Request) => {
          let path = new URL(req.url).pathname
          if (path == '/api/query') {
            let { q } = await req.clone().json()
            let { space: _, ...read } = updatesAsked(q) ?? {}
            if (updatesAsked(q)) asked.push(read)
            if (q == UPDATE_WAITING) asked.push({ count: true })
          }
          return stub.fetch(req)
        },
      }
    },
  }
  try {
    await (await page()).text()
  } finally {
    p.env.BUILDER = binding
  }
  return asked
}

test('history asks the Operator only for what it draws', async () => {
  let space = (await directoryOf(p.env.STORE).at(eid))!
  let who = { person: ada, role: 'owner' as const, space: eid }
  let seat = { space, who }
  let archived = { archived: true }
  let none = Promise.resolve(new Map())
  assertEquals(
    await askedBy(() => updatesPage(p.env, space, who, {}, archived)),
    [archived],
  )
  assertEquals(
    await askedBy(() =>
      allUpdatesPage(p.env, seat, [seat], {}, none, true, clock(), undefined, {
        q: 'footpath',
      })
    ),
    [{ q: 'footpath' }],
  )
})

let archiveFixture = async () => {
  let space = (await directoryOf(p.env.STORE).at(eid))!
  let who = { person: ada, role: 'owner' as const }
  let time = testClock()
  let reports: Bundle[] = []
  let env = {
    ...p.env,
    CLOCK: time,
    ERRORS: {
      send: (rows: Bundle[]) => {
        reports.push(...rows)
        return Promise.resolve()
      },
    },
  }
  let errors = () =>
    reports.filter((row) => row.error).map((row) => ({
      request: ((row.error as Comp).tags as Comp).request,
      space: ((row.error as Comp).tags as Comp).space,
      value: (row.exception as Comp).value,
    }))
  return { env, time, space, who, errors }
}

test('All updates finishes Archived with the spaces that answered and reports a stalled one', async () => {
  let { env, time, space, who, errors } = await archiveFixture()
  let stalled = { ...space, eid: crypto.randomUUID(), slug: 'slow' }
  let late = Promise.withResolvers<Response>()
  let words = 'An archived update from a space that answered.'
  let updates: Update[] = [{
    eid: crypto.randomUUID(),
    needs: false,
    at: '2026-12-15T00:00:00Z',
    unread: false,
    dismissed: true,
    words,
  }]
  env.BUILDER = {
    idFromName: (name) => name,
    get: (name) => ({
      fetch: () =>
        name == stalled.eid ? late.promise : Promise.resolve(
          Response.json([
            updatesRow({ space: space.eid }, { updates, waiting: 0 }),
          ]),
        ),
    }),
  }
  let home = { space, who }
  try {
    let doc = await tracked(env, {}, async () => {
      let answer = await allUpdatesPage(
        env,
        home,
        [home, { space: stalled, who }],
        {},
        Promise.resolve(new Map()),
        true,
        clock(),
        undefined,
        { archived: true },
      )
      let markup = answer.text()
      await time.advance(ARCHIVE_WAIT)
      return parseHTML(await markup).document
    })
    assertStringIncludes(doc.querySelector('#content')!.textContent!, words)
    assertStringIncludes(
      doc.querySelector('[data-updates-unavailable]')!.textContent!,
      'Reload to try again.',
    )
    assertEquals(errors(), [{
      request: 'Archived updates',
      space: 'slow',
      value: `Archived updates timed out after ${ARCHIVE_WAIT} ms`,
    }])
  } finally {
    late.resolve(
      Response.json([
        updatesRow({ space: stalled.eid }, { updates: [], waiting: 0 }),
      ]),
    )
  }
})

test('a space’s Archived page says when its Operator read failed and reports the error', async () => {
  let { env, space, who, errors } = await archiveFixture()
  env.BUILDER = {
    idFromName: (name) => name,
    get: () => ({
      fetch: () => Promise.reject(Error('The Operator archive read failed')),
    }),
  }
  let doc = await tracked(env, {}, async () =>
    parseHTML(
      await (await updatesPage(env, space, who, {}, { archived: true })).text(),
    ).document)
  let unavailable = doc.querySelector('[data-updates-unavailable]')
  assertStringIncludes(unavailable!.textContent!, 'Reload to try again.')
  assertEquals(doc.body.textContent!.includes('Nothing archived'), false)
  assertEquals(errors(), [{
    request: 'Archived updates',
    space: space.slug,
    value: 'The Operator archive read failed',
  }])
})

test('a run nobody watches that fails on yaks.app leaves a line in its conversation, and no Update', async () => {
  let before = (await read(ada)).updates.length
  failing = true
  await receive(
    store,
    { space: eid, person: ada, channel: 'wake' },
    'Send the weekly digest',
  )
  await service.drain()
  assertEquals((await read(ada)).updates.length, before)
  let lines = await store.g.read(
    line`.entry.session=${rootOf(eid, ada)}&.channel.name=event&.notice&*`,
  )
  assertEquals(lines.length, 1)
  let turns = asked.length
  await receive(store, { space: eid, person: ada, channel: 'chat' }, 'Hello')
  await service.drain()
  assertEquals(asked.length, turns + 1)
  assertStringIncludes(asked.at(-1)!, 'stopped this work before it finished')
})

test('a generic answer to an approval resumes once, after its approved call', async () => {
  let title = 'Report back about the lamps'
  // Asked after reading someone else's words.
  script.push(
    call('graph_query', await overheard(store)),
    call('approval_request', { tool: 'task_new', args: { title }, say: title }),
    said('Please approve this.'),
  )
  await receive(store, { space: eid, person: ada, channel: 'chat' }, 'Lamps')
  await service.drain()
  let approval = (await read(ada)).updates.find((u) =>
    u.words.startsWith(`${title} (`)
  )!
  let before = asked.length
  script.push(said('I created the task about the lamps.'))
  await decide(approval.eid, 'Approve')
  await service.drain()
  let request = decisionWords(approval.eid)
  let [input] = await store.g.get([inputOf(request)])
  assertEquals((input?.entry as Comp | undefined)?.session, rootOf(eid, ada))
  assertStringIncludes(asked.at(-1)!, 'was carried out with task_new')
  assertEquals(asked.length, before + 1)
  assertEquals((await store.g.read(line`.doc.title=${title} .task`)).length, 1)
  assertEquals(
    (await read(ada)).updates.some((u) =>
      u.words == 'I created the task about the lamps.'
    ),
    false,
  )
  await service.drain()
  assertEquals(asked.length, before + 1)
})

test('a chat reply is never an Update, and a turn is told when its person is away', async () => {
  let AWAY = 'They are not looking at this conversation'
  let before = (await read(ada)).updates.length
  // The app some of the words are asked beside.
  await directoryOf(p.env.STORE).apply({
    entities: [{
      entity: { eid: hall },
      app: { slug: 'hall', version: 0, space: eid, access: 'private' },
    }],
  }, { 'x-yak-person': ada, 'x-yak-role': 'owner' })
  try {
    for (let state of ['here', 'background', 'away'] as const) {
      await where(state)
      // The space's chat, and the one beside an app.
      for (
        let asking of [
          { channel: 'chat' },
          { channel: CONTENT_CHAT, about: hall },
        ]
      ) {
        script.push(said(`Booked while ${state}.`))
        let request = await receive(
          store,
          { space: eid, person: ada, ...asking },
          'Book it',
        )
        await service.drain()
        let [input] = await store.g.get([inputOf(request)])
        let framing = String(
          (input?.channel as Comp | undefined)?.framing ?? '',
        )
        let why = `${asking.channel} ${state}`
        assertEquals(framing.includes(AWAY), state != 'here', why)
        assertEquals(asked.at(-1)!.includes('Book it'), true)
        if (asking.channel == CONTENT_CHAT) {
          assertEquals(tooled.at(-1)!.includes('notification_send'), true, why)
        }
      }
    }
    assertEquals((await read(ada)).updates.length, before)
  } finally {
    await where('here')
  }
})

test('dismissing from every space’s Updates comes back there, and never off yaks.app', async () => {
  let space = (await directoryOf(p.env.STORE).at(eid))!
  let who = { person: ada, role: 'owner' as const, space: eid }
  let dismiss = async (back: string) => {
    await store.g.apply([notification({ to: ada, words: back })], {
      trusted: true,
    })
    let [u] = (await read(ada)).updates.filter((u) => u.words == back)
    let sent = await updatesAnswer(
      updatesDesk(p.env),
      new Request('https://yaks.app' + talkPath('updates', 'club'), {
        method: 'POST',
        body: new URLSearchParams({ dismiss: u.eid, back }),
      }),
      space,
      who,
    )
    return sent.headers.get('location')
  }
  assertEquals(await dismiss(talkPath('updates')), talkPath('updates'))
  assertEquals(
    await dismiss('https://elsewhere.example/'),
    talkPath('updates', 'club'),
  )
})

let ALL_AT = '/updates?in=club'

test('every Operator page holds the chat, its Updates, every space’s and its Dashboard as views: the one opened shown, the others hidden, each with its own script', async () => {
  let space = (await directoryOf(p.env.STORE).at(eid))!
  let who = { person: ada, role: 'owner' as const, space: eid }
  let other = crypto.randomUUID()
  let beside = {
    spaces: [
      { eid, slug: 'club', title: 'Book club', owner: true, own: true },
      { eid: other, slug: 'mill', title: 'Mill', owner: false, own: false },
    ],
  }
  let page = async (r: Promise<Response>) => [
    ...parseHTML(await (await r).text()).document.querySelectorAll(
      '[data-talk-view]',
    ),
  ]
  let views = async (r: Promise<Response>) =>
    (await page(r)).map((v) => [
      JSON.parse(v.getAttribute('data-talk-view')!).here,
      v.hasAttribute('hidden') ? 'hidden' : 'shown',
      v.querySelector('[data-operator-chat]')
        ? 'chat'
        : v.querySelector('[data-dashboard-view]')
        ? 'dashboard'
        : v.querySelector('[data-operator-opening]')
          ?.getAttribute('data-operator-opening') ?? 'news',
    ])
  assertEquals(await views(chatPage(p.env, space, who, 'new', beside)), [
    ['/club/operator', 'shown', 'chat'],
    ['/club/updates', 'hidden', 'news'],
    ['/updates?in=club', 'hidden', 'news'],
    ['/club', 'hidden', 'dashboard'],
  ])
  assertEquals(await views(updatesPage(p.env, space, who, beside)), [
    ['/club/updates', 'shown', 'news'],
    ['/club/operator', 'hidden', '/club/operator?conversation=1'],
    ['/updates?in=club', 'hidden', 'news'],
    ['/club', 'hidden', 'dashboard'],
  ])
  let seat = { space, who }
  assertEquals(
    await views(
      allUpdatesPage(p.env, seat, [seat], beside, Promise.resolve(new Map())),
    ),
    [
      ['/updates?in=club', 'shown', 'news'],
      ['/club/operator', 'hidden', '/club/operator?conversation=1'],
      ['/club/updates', 'hidden', 'news'],
      ['/club', 'hidden', 'dashboard'],
    ],
  )
  // A page that is none of them holds them too.
  assertEquals(
    await views(updatesPage(p.env, space, who, beside, { archived: true })),
    [
      ['/club/updates?dismissed', 'shown', 'news'],
      ['/club/updates', 'hidden', 'news'],
      ['/updates?in=club', 'hidden', 'news'],
      ['/club', 'hidden', 'dashboard'],
    ],
  )
  // Every space's cards are drawn in the browser, from each one the side
  // offers.
  let all = (await page(chatPage(p.env, space, who, 'new', beside))).find(
    (v) => JSON.parse(v.getAttribute('data-talk-view')!).here == ALL_AT,
  )!
  assertEquals(
    JSON.parse(
      all.querySelector<HTMLElement>('[data-updates-view]')!.dataset
        .updatesView!,
    ).spaces.map((s: { eid: string }) => s.eid),
    [eid, other],
  )
})

test('Updates shown in place are read, as opening their page reads them', async () => {
  await store.g.apply([
    notification({ to: eid, words: 'Cy joined Book club.', by: bo, id: 'cy' }),
  ], { trusted: true })
  let unread = async () =>
    (await read(ada)).updates.filter((u) => u.unread && !u.needs).length
  assertEquals(await unread() > 0, true)
  let entity = { eid: crypto.randomUUID() }
  let seen = await updatesApply(
    updatesDesk(p.env, directoryOf(p.env.STORE)),
    [{
      entity,
      inboxAction: { space: eid, kind: 'seen', target: eid, answer: '' },
    }],
    ada,
    undefined,
    clock(),
  )
  assertEquals(await seen.json(), [{
    entity,
    inboxReceipt: { label: 'Read' },
  }])
  assertEquals(await unread(), 0)
})

test("words sent from an update's card reach the Operator, and the card opens their chat", async () => {
  let joined = (await read(ada)).updates.find((u) =>
    u.words == 'Bo joined Book club.'
  )!
  let entity = { eid: crypto.randomUUID() }
  let sent = await updatesApply(
    updatesDesk(p.env, directoryOf(p.env.STORE)),
    [{
      entity,
      inboxAction: {
        space: eid,
        kind: 'reply',
        target: joined.eid,
        answer: 'See you Monday!',
      },
    }],
    ada,
    undefined,
    clock(),
  )
  let [{ inboxReceipt }] = await sent.json()
  assertEquals(inboxReceipt.label, 'Sent')
  assertStringIncludes(inboxReceipt.href, chatPath('club') + '/')
  await service.drain()
  assertStringIncludes(asked.at(-1)!, 'See you Monday!')
})

test('a page marks read only the Updates it drew', async () => {
  let [drawn, past] = ['drawn', 'past'].map((id) =>
    notification({ to: eid, words: `Seen ${id}.`, by: bo, id })
  )
  await store.g.apply([drawn, past], { trusted: true })
  let unread = async () =>
    (await read(ada)).updates.filter((u) =>
      u.unread && [drawn, past].some((n) => n.entity.eid == u.eid)
    ).map((u) => u.words)
  assertEquals(await unread(), ['Seen past.', 'Seen drawn.'])
  await updating(store, as(ada), { seen: [drawn.entity.eid] })
  assertEquals(await unread(), ['Seen past.'])
})

test('All Updates sends its heading before the cards and carries the cards in the same page', async () => {
  let words = 'A notice waiting for the All Updates cards.'
  await store.g.apply([notification({ to: ada, words })], { trusted: true })
  let space = (await directoryOf(p.env.STORE).at(eid))!
  let seat = { space, who: { person: ada, role: 'owner' as const } }
  let page = await allUpdatesPage(
    p.env,
    seat,
    [seat],
    {},
    Promise.resolve(new Map()),
    false,
  )
  let reader = page.body!.getReader()
  let decode = new TextDecoder()
  let first = decode.decode((await reader.read()).value)
  assertStringIncludes(first, 'All updates')
  assertEquals(first.includes(words), false)
  let rest = decode.decode((await reader.read()).value)
  assertEquals((await reader.read()).done, true)
  let doc = parseHTML(first + rest).document
  let shown = doc.querySelector('[data-talk-view]:not([hidden])')!
  assertStringIncludes(
    shown.querySelector('[data-updates-view]')!.textContent!,
    words,
  )
  assertEquals(!!doc.querySelector('script[src*="_updates.js"]'), true)
  assertEquals(
    (await read(ada)).updates.find((u) => u.words == words)?.unread,
    true,
  )
})

test("the store's /query answers a person's Updates as its old door does, and only theirs", async () => {
  let plain = (v: unknown) => JSON.parse(JSON.stringify(v))
  let ask = async (person: string, asked: object, contentApp?: string) =>
    updatesFound(
      await asking(store, { person, space: eid, contentApp })(
        updatesRead({ space: eid, ...asked }),
      ) as Bundle[],
    )
  for (let person of [ada, bo]) {
    for (
      let filter of [{}, { archived: true }, { snoozed: true }, {
        q: 'Recipes',
      }]
    ) {
      let { updates, waiting } = (await ask(person, filter))!
      assertEquals(
        { updates, waiting },
        plain(await updating(store, as(person), filter)),
      )
    }
    let [row] = await asking(store, as(person))(UPDATE_WAITING) as Bundle[]
    assertEquals(
      { waiting: waitingFrom(row).count },
      await updating(store, as(person), { count: true }),
    )
  }
  assertEquals(await ask(ada, { space: hall }), undefined)
  assertEquals(await ask(ada, { shown: crypto.randomUUID() }), undefined)
  assertEquals(
    await ask(ada, {}, crypto.randomUUID()).catch(() => undefined),
    undefined,
  )
})

test("what a person does with an update is written through the store's /apply, and a refusal comes back on its row", async () => {
  let space = (await directoryOf(p.env.STORE).at(eid))!
  let act = async (acting: Acting, contentApp?: string) =>
    actedOf(
      await storeApply(
        p.env,
        space,
        { person: ada, role: 'owner', contentApp },
        [updateAct(acting)],
      ),
    )
  let [first, second, bos] = [[ada, 'First'], [ada, 'Second'], [bo, 'Bo’s']]
    .map(([to, words]) => notification({ to, words }))
  let question = crypto.randomUUID()
  await store.g.apply([first, second, bos, {
    entity: { eid: question },
    task: {},
    decision: {
      question: 'Which paper?',
      choices: [{ label: 'Warm' }, { label: 'Cool' }],
    },
    filed: { project: eid, assignee: ada },
  }], { trusted: true })
  let [one, two] = [first, second].map((b) => b.entity.eid)
  let shown = async (update: string) =>
    (await read(ada)).updates.find((u) => u.eid == update)

  assertEquals(await act({ update: eid, act: 'seen', seen: [one] }), {})
  assertEquals((await shown(one))?.unread, false)
  assertEquals((await shown(two))?.unread, true)

  let until = new Date(Date.now() + 86_400_000).toISOString()
  assertEquals(await act({ update: one, act: 'snooze', until }), {})
  assertEquals(await shown(one), undefined)
  assertEquals(await act({ update: one, act: 'unsnooze' }), {})
  assertEquals((await shown(one))?.eid, one)
  assertEquals(await act({ update: one, act: 'dismiss' }), {})
  assertEquals(await shown(one), undefined)

  let id = crypto.randomUUID()
  assertEquals(
    await act({ update: two, act: 'reply', say: 'Thank you', id }),
    { request: id },
  )
  assertEquals(
    await act({ update: question, act: 'choose', choice: 'Warm' }),
    {},
  )
  await service.drain()
  let [row] = await store.g.get([question])
  assertEquals((row.decided as Comp).choice, 'Warm')
  assertEquals((row.decided as Comp).by, ada)

  for (
    let refused of [
      { update: two, act: 'reply', say: ' ' },
      { update: two, act: 'snooze', until: '2020-01-01T00:00:00Z' },
      { update: bos.entity.eid, act: 'dismiss' },
    ] as Acting[]
  ) assertEquals(!!(await act(refused)).refused?.message, true, refused.act)
  let [kept] = (await read(bo)).updates.filter((u) => u.eid == bos.entity.eid)
  assertEquals(kept.unread, true)

  // A content panel shows no Updates, so nothing is done with one there.
  await assertRejects(() =>
    act({ update: two, act: 'dismiss' }, crypto.randomUUID())
  )
  assertEquals((await shown(two))?.eid, two)
})

test('opening a conversation reads what came from it, for its reader alone, and counts what is left', async () => {
  let space = (await directoryOf(p.env.STORE).at(eid))!
  let open = async (update: string, contentApp?: string) =>
    actedOf(
      await storeApply(
        p.env,
        space,
        { person: ada, role: 'owner', contentApp },
        [updateAct({ update, act: 'opened' })],
      ),
    )
  let [chat, other] = [crypto.randomUUID(), crypto.randomUUID()]
  let told = (to: string, via: string) =>
    notification({ to, words: 'The tables are set.', by: eid, via })
  let [here, there, bos] = [told(ada, chat), told(ada, other), told(bo, chat)]
  await store.g.apply([
    ...[chat, other].map((session) => ({
      entity: { eid: session },
      session: {},
      operator_session: { space: eid, person: ada },
    })),
  ], { trusted: true })
  // Each by its own run: a batch is written by one hand.
  for (let row of [here, there, bos]) {
    await store.g.apply([row], { trusted: true })
  }
  let unread = async (person: string, row: Bundle) =>
    (await read(person)).updates.find((u) => u.eid == row.entity.eid)?.unread
  let before = await read(ada)
  assertEquals(await unread(ada, here), true)

  // A content panel shows no Updates, so opening its chat reads none.
  await assertRejects(() => open(chat, crypto.randomUUID()))
  assertEquals(await unread(ada, here), true)

  let counts = {
    waiting: before.waiting - 1,
    needs: before.updates.filter((u) => u.needs).length,
  }
  assertEquals(await open(chat), { counts })
  assertEquals(
    [await unread(ada, here), await unread(ada, there), await unread(bo, bos)],
    [false, true, true],
  )
  assertEquals((await read(ada)).waiting, counts.waiting)
  assertEquals(await open(chat), { counts })
})
