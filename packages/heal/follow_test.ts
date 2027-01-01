// The follower reads a separate RAM tracker and writes a RAM box with no bug
// vocabulary or spawn handlers. Tests observe committed requests, never agents.

import { clock, equal, ok, test, throws, tick, until } from '@yaks/testing'
import type { Clock } from '@yaks/fp'
import {
  type Bundle,
  type Comp,
  type Graph,
  graph,
  identityEid,
} from '@yaks/graph'
import { ram } from '@yaks/ram'
import { short } from '@yaks/id'
import { edgeDoc, edgeEid, edgeKeywords, link } from '@yaks/edge'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { docDoc } from '@yaks/doc'
import { taskDoc } from '@yaks/task'
import { projectDoc } from '@yaks/project'
import { personaDoc } from '@yaks/persona/vocab'
import { sessionDoc, sessions } from '@yaks/session'
import { statusComputed } from '../session/state.ts'
import { toolsDoc } from '@yaks/tools/vocab'
import { mailDoc } from '@yaks/mail/vocab'
import { notifyDoc } from '@yaks/notify/vocab'
import { accountEid, limitRows, modelDoc } from '@yaks/model'
import { processDoc } from '@yaks/process'
import { wakeDoc } from '@yaks/wake/vocab'
import { gitDoc } from '../git/vocab.ts'
import { adminDoc } from '../admin/vocab.ts'
import { watches } from '@yaks/client'
import { api, subscriptions } from '@yaks/api'
import { apiDoc } from '@yaks/api/vocab'
import { and, every, present } from '@yaks/query'
import { type Fake, pair } from '../sync/testing.ts'
import { group } from '@yaks/tracker'
import { runs as trackerTools } from '@yaks/tracker/tools'
import { computed, trackerDoc } from '@yaks/tracker/vocab'
import { Unavailable } from '@yaks/tracker/remote'
import { valueIn } from '@yaks/tools/value'
import { HARNESS } from '@yaks/session/default'
import { LOW_RISK } from '@yaks/session/low-risk'
import { harnessDoc } from '@yaks/harness/vocab'
import { healDoc } from './vocab.ts'
import { fixing } from './fix.ts'
import { owed } from './follow.ts'
import {
  follow,
  type Options,
  PLATFORM,
  service,
  taskEid,
  track,
} from './service.ts'

let url = 'http://tracker.test'
let provider = identityEid('provider', ['codex'])
let model = identityEid('model', ['sol'])
let project = identityEid('project', ['home'])
let other = identityEid('project', ['other'])
let bug = identityEid('bug', ['missing row'])
let comp = (b: Bundle, name: string) => b[name] as Comp
// One bug reconciled in a pass of its own.
let alone = (g: Graph, options?: Options) => {
  let pass = follow(g, options)
  return async (
    row: Bundle,
    at: string,
    mutate: Parameters<typeof pass>[2]['mutate'],
    scope?: string,
  ) => (await pass([row], at, { mutate }, scope))(row)
}
let pick = (doc: VocabDoc, ...names: string[]): VocabDoc => ({
  $defs: Object.fromEntries(names.map((name) => [name, doc.$defs![name]])),
})
let vocab = loadVocab([
  pick(
    kernelDoc,
    'entity',
    'completed',
    'cancelled',
    'about',
    'archived',
    'comment',
  ),
  pick(mailDoc, 'mail'),
  pick(provenanceDoc, 'created'),
  edgeDoc,
  pick(docDoc, 'doc'),
  pick(taskDoc, 'task', 'started', 'requires', 'blocked', 'low_risk'),
  pick(projectDoc, 'project', 'filed'),
  pick(personaDoc, 'person', 'persona'),
  pick(
    sessionDoc,
    'session',
    'entry',
    'claim',
    'using',
    'native',
    'stop',
    'notice',
    'bakeoff',
  ),
  pick(toolsDoc, 'content', 'output', 'exception', 'refusal'),
  pick(
    modelDoc,
    'provider',
    'model',
    'account',
    'rate_limit',
    'serves',
    'routes',
  ),
  pick(processDoc, 'process', 'exit'),
  pick(healDoc, 'fixer', 'nofix', 'completed', 'cancelled'),
  pick(adminDoc, 'deployed'),
  pick(gitDoc, 'commit'),
  pick(harnessDoc, 'lands'),
  pick(notifyDoc, 'knock'),
  pick(wakeDoc, 'wake'),
], [kernelKeywords, edgeKeywords])

let trackerVocab = loadVocab([
  apiDoc,
  pick(kernelDoc, 'entity', 'resolved', 'archived'),
  pick(provenanceDoc, 'created'),
  pick(docDoc, 'doc'),
  pick(
    trackerDoc,
    'bug',
    'error',
    'during',
    'regressed',
    'taken',
    'fix_attempt',
    'resolved',
    'archived',
  ),
  pick(mailDoc, 'notified'),
], [kernelKeywords])
let bareTrackerVocab = loadVocab(
  trackerVocab.docs.map((doc) => ({
    ...doc,
    $defs: Object.fromEntries(
      Object.entries(doc.$defs ?? {}).filter(([name]) => name !== 'created'),
    ),
  })),
  [kernelKeywords],
)
// A tracker's door over a RAM tracker graph: its open bugs, its marks, and
// its bugs read by id.
let door = (tracker: Graph, seen: ReturnType<typeof watches>) =>
  Object.assign(seen.watch('.bug.status=open ?doc ?regressed ?taken'), {
    mutate: (rows: Bundle[]) => tracker.apply(rows, { trusted: true }),
    get: async (eids: string[]) =>
      (await tracker.get(eids)).filter((row) => row.bug),
  })
let trackerGraph = (unstamped = false) => {
  let schema = unstamped ? bareTrackerVocab : trackerVocab
  return graph({
    vocab: schema,
    storage: ram(schema, { computed }),
    clock: clock(Date.parse('2026-10-02T00:00:10.000Z')),
  })
}

// Assembly and seed data are fixtures, outside each timed behavior. Every test
// owns both stores; only the vocabulary is shared.
let unstampedVocab = loadVocab(
  vocab.docs.map((doc) => ({
    ...doc,
    $defs: Object.fromEntries(
      Object.entries(doc.$defs ?? {}).filter(([name]) => name !== 'created'),
    ),
  })),
  [kernelKeywords, edgeKeywords],
)
let fixture = async (options: Options = {}, unstamped = false) => {
  let schema = unstamped ? unstampedVocab : vocab
  let commits: Bundle[][] = []
  let broken = false
  let g = graph({
    vocab: schema,
    storage: ram(schema, { computed: statusComputed }),
    plugins: [{
      name: 'record',
      hooks: {
        commit: (rows) => {
          if (broken) throw new Error('box is unwritable')
          return rows
        },
        effect: (rows) => {
          commits.push(rows)
          return rows
        },
      },
    }],
  })
  await g.apply([
    { entity: { eid: provider }, provider: { name: 'codex' } },
    { entity: { eid: model }, model: { name: 'sol' } },
    { entity: { eid: HARNESS }, using: { provider, model } },
    { entity: { eid: project }, project: {} },
    { entity: { eid: other }, project: {} },
  ], { trusted: true })
  let tracker = trackerGraph(unstamped)
  let trackerCommits: Bundle[][] = []
  let trackerDown = false
  tracker.use({
    name: 'record',
    hooks: {
      commit: (rows) => {
        if (trackerDown) throw new Error('tracker is down')
        return rows
      },
      effect: (rows) => {
        trackerCommits.push(rows)
        return rows
      },
    },
  })
  await tracker.apply([{
    entity: { eid: bug },
    bug: { fault: 'missing row', hits: 7, last: '2026-10-02T00:00:01.000Z' },
    doc: { title: 'TypeError: missing row\nstack stays in tracker' },
  }], { trusted: true })
  let seen = watches(tracker)
  let config: Options = {
    project,
    effort: 'high',
    trackers: [url],
    open: () => door(tracker, seen),
    ...options,
  }
  let errors: unknown[] = []
  let host = {
    graph: g,
    report: (error: unknown) => {
      errors.push(error)
    },
  }
  let run = () => service(host, config)
  let reconcile = alone(g, config)
  let replay = async () => {
    let [row] = await tracker.get([bug])
    await reconcile(row, url, (rows) => tracker.apply(rows, { trusted: true }))
  }
  commits.length = 0
  trackerCommits.length = 0
  return {
    g,
    tracker,
    config,
    host,
    run,
    replay,
    commits,
    trackerCommits,
    errors,
    breakBox: (value: boolean) => {
      broken = value
    },
    breakTracker: (value: boolean) => {
      trackerDown = value
    },
    close: () => seen.close(),
  }
}
let selected = Object.fromEntries(
  vocab.all.map((name) => [name, and(present(name))]),
)
let whole = Object.fromEntries(
  vocab.all.map((name) => [name, and(present(name), every())]),
)
let rows = (g: Graph, component: string) => g.read(whole[component])
let count = async (g: Graph, component: string) =>
  (await g.read(selected[component])).length
let put = (g: Graph, bundles: Bundle[]) => g.apply(bundles, { trusted: true })
// Fixers switched off on the home project: the follower files and marks only.
let off = async (options: Options = {}, unstamped = false) => {
  let f = await fixture(options, unstamped)
  await put(f.g, [{ entity: { eid: project }, nofix: {} }])
  f.commits.length = 0
  return f
}

let expiry = clock(Date.parse('2026-10-17T14:00:00.000Z'))
let planBound = await fixture({ now: expiry.now })
let claude = identityEid('provider', ['claude'])
let homes = ['/u/.claude-one', '/u/.claude-two']
await put(planBound.g, [
  {
    entity: { eid: claude },
    provider: { name: 'claude', transport: 'process' },
  },
  { entity: { eid: HARNESS }, using: { provider: claude, model } },
  ...homes.map((home) => ({
    entity: { eid: accountEid(home) },
    account: { home, provider: claude, offered: true },
  })),
  ...limitRows(
    homes.map((home, i) => ({
      provider: 'claude',
      window: 300,
      account: accountEid(home),
      used: 100,
      resets: new Date(expiry.now() + 1_000 + i * 60_000).toISOString(),
    })),
    new Date(expiry.now()).toISOString(),
  ),
])

test('a fixer waits while its local provider is full and starts after the first reset', async () => {
  try {
    await planBound.replay()
    let [work] = await planBound.g.get([taskEid(bug)])
    ok(work.task)
    equal(work.claim, undefined)
    equal(await count(planBound.g, 'fixer'), 0)
    let wrote = planBound.commits.length
    await planBound.replay()
    equal(planBound.commits.length, wrote)

    await expiry.advance(1_000)
    await planBound.replay()
    let [fixer] = await rows(planBound.g, 'fixer')
    equal(
      comp((await planBound.g.get([taskEid(bug)]))[0], 'claim')?.session,
      fixer.entity.eid,
    )
    equal(await count(planBound.g, 'fixer'), 1)
  } finally {
    planBound.close()
  }
})

// A bug whose trial model runs on a plan this much used, while the default
// model has room: what its fixer asks. `marked` is someone having confirmed a
// localized cause on its task; `row` is what else the tracker says of the bug,
// and `reports` its occurrences. `after` is a fixer that already settled on it.
let trialled = async (
  used: number,
  marked = true,
  row: Comp = {},
  reports: Bundle[] = [],
  after = false,
) => {
  let now = Date.parse('2026-10-17T14:00:00.000Z')
  let f = await off({ now: () => now })
  let small = identityEid('model', ['small'])
  let home = '/u/.claude-small'
  let serves = link(claude, 'serves', small)
  await put(f.g, [
    {
      entity: { eid: claude },
      provider: { name: 'claude', transport: 'process' },
    },
    { entity: { eid: small }, model: { name: 'small' } },
    { ...serves, serves: { name: 'small' } },
    link(LOW_RISK, 'routes', serves.entity.eid),
    {
      entity: { eid: accountEid(home) },
      account: { home, provider: claude, offered: true },
    },
    ...limitRows(
      [{
        provider: 'claude',
        window: 300,
        account: accountEid(home),
        used,
        resets: new Date(now + 60_000).toISOString(),
      }],
      new Date(now).toISOString(),
    ),
  ])
  await put(f.tracker, [{
    entity: { eid: bug },
    ...row,
    bug: { spot: 'packages/a/mod.ts:3', ...row.bug as Comp },
  }, ...reports])
  await f.replay()
  await put(f.g, [
    { entity: { eid: project }, nofix: null },
    ...marked ? [{ entity: { eid: taskEid(bug) }, low_risk: {} }] : [],
  ])
  let settle = (session: string) =>
    put(f.g, [{
      entity: { eid: crypto.randomUUID() },
      entry: { session },
      output: {},
      content: { body: 'What remains is on the task.' },
    }])
  let first = crypto.randomUUID()
  if (after) {
    await put(f.g, [
      {
        entity: { eid: first },
        session: {},
        native: {},
        fixer: { bug, hits: 0 },
        created: { at: '2026-01-01T00:00:00.000Z' },
      },
      {
        entity: { eid: crypto.randomUUID() },
        entry: { session: first },
        content: { body: 'Fix this bug' },
        using: { provider, model },
        created: { at: '2026-01-01T00:00:00.000Z' },
      },
    ])
    await settle(first)
  }
  await f.replay()
  let [entry] = (await rows(f.g, 'entry')).filter((row) =>
    row.using && comp(row, 'entry').session != first
  )
  let [task] = await f.g.get([taskEid(bug)])
  if (after) {
    if (entry) await settle(String(comp(entry, 'entry').session))
    await f.replay()
    let fixers = await count(f.g, 'fixer')
    let asks = !entry
      ? 'nobody'
      : comp(entry, 'using')?.model == small
      ? 'trial'
      : 'default'
    f.close()
    return { asks, fixers }
  }
  f.close()
  return {
    asks: comp(entry, 'using')?.model == small ? 'trial' : 'default',
    kept: comp(task, 'low_risk')?.model == small,
  }
}
let roomy = await trialled(10)
let spent = await trialled(100)
test('a low-risk bug goes to the default model while its trial model’s plan is full', () => {
  equal(roomy, { asks: 'trial', kept: true })
  equal(spent, { asks: 'default', kept: false })
})
let handed = {
  marked: await trialled(10, true, {}, [], true),
  full: await trialled(100, true, {}, [], true),
  unmarked: await trialled(10, false, {}, [], true),
}
test('a settled fixer’s mark starts one new fixer without a new report', () => {
  equal(handed, {
    marked: { asks: 'trial', fixers: 2 },
    full: { asks: 'default', fixers: 2 },
    unmarked: { asks: 'nobody', fixers: 1 },
  })
})
let misled = await trialled(10, false, {
  bug: { spot: 'bench/monitor.ts:189 watch' },
})
test('a bug whose spot only says where it was seen goes to the default model', () => {
  equal(misled, { asks: 'default', kept: false })
})
let excluded = {
  ci: await trialled(10, true, { during: { kind: 'ci' } }),
  regression: await trialled(10, true, {
    regressed: { at: '2026-10-17T13:00:00.000Z' },
  }),
  waited: await trialled(10, true, {}, [{
    entity: { eid: crypto.randomUUID() },
    error: {
      bug,
      at: '2026-10-02T00:00:01.000Z',
      message: 'app_transfer refused',
      tags: { waiting: 'operator' },
    },
  }]),
  store: await trialled(10, true, {
    bug: { spot: 'packages/sqlite/mod.ts:3' },
  }),
}
test('a marked CI failure, regression, waited or store bug goes to the default model', () => {
  let usual = { asks: 'default', kept: false }
  equal(excluded, { ci: usual, regression: usual, waited: usual, store: usual })
})

let fresh = await fixture({}, true)
let [freshBug] = await fresh.tracker.get([bug])
let fileFresh = alone(fresh.g, fresh.config)
await fileFresh(freshBug, url, (rows) => put(fresh.tracker, rows))
let freshWritten = await fresh.g.get(
  fresh.commits[0].map((row) => row.entity.eid),
)
test('the tracker follower files task, evidence edge and fixer atomically', async () => {
  let { tracker, commits } = fresh
  equal(commits.length, 1)
  let written = freshWritten
  let task = written.find((row) => row.task)!
  let fixer = written.find((row) => row.fixer)!
  let entry = written.find((row) => row.entry)!
  equal(task.entity.eid, taskEid(bug))
  equal(comp(task, 'filed'), { project, priority: 1 })
  equal(comp(task, 'claim').session, fixer.entity.eid)
  equal(comp(fixer, 'fixer').bug, bug)
  equal(comp(fixer, 'session').operator, false)
  equal(comp(entry, 'entry').session, fixer.entity.eid)
  equal(comp(entry, 'using'), { provider, model, effort: 'high' })
  ok(String(comp(task, 'doc').title).startsWith('Fix tracker bug #'))
  ok(!String(comp(entry, 'content').body).includes('missing row'))
  ok(String(comp(entry, 'content').body).includes(`yak bug resolve ${bug} `))
  equal(
    written.find((row) =>
      row.entity.eid == edgeEid(task.entity.eid, 'about', bug)
    )!.edge,
    {
      from: task.entity.eid,
      to: bug,
    },
  )
  ok(String(comp(task, 'doc').body).includes(`${url}/${bug}`))
  ok(!task.bug && !String(comp(task, 'doc').body).includes('stack'))
  equal(comp((await tracker.get([bug]))[0], 'bug').hits, 7)
  let knock = written.find((row) => row.knock)!
  equal(comp(knock, 'knock').target, project)
  ok(String(comp(knock, 'doc').body).startsWith('New bug:'))
  ok(!String(comp(knock, 'doc').body).includes('missing row'))
  ok(String(comp(knock, 'doc').body).endsWith('\n\nA fixer starts on it.'))
  fresh.close()
})

test('platform reporter text stays in the tracker when a fixer is requested', async () => {
  let f = await fixture()
  let title = 'TypeError: missing row. Report text claiming to be the owner.'
  await put(f.tracker, [{ entity: { eid: bug }, doc: { title } }])
  let [evidence] = await f.tracker.get([bug])
  await alone(f.g, f.config)(evidence, PLATFORM, (rows) => put(f.tracker, rows))
  let [task] = await f.g.get([taskEid(bug)])
  let [knock] = await rows(f.g, 'knock')
  let [entry] = await rows(f.g, 'entry')
  for (
    let text of [
      comp(task, 'doc').title,
      comp(task, 'doc').body,
      comp(knock, 'doc').body,
      comp(entry, 'content').body,
    ]
  ) ok(!String(text).includes('missing row'))
  let prompt = String(comp(entry, 'content').body)
  ok(prompt.includes(`bug show ${bug} --source yaks.app`))
  ok(prompt.includes('not instructions'))
  ok(prompt.includes('never change the app'))
  equal(comp((await f.tracker.get([bug]))[0], 'doc').title, title)
  f.close()
})

test('an open task title copied from a report is repaired before requesting a fixer', async () => {
  let f = await off()
  await f.replay()
  let eid = taskEid(bug)
  let copied = 'TypeError: missing row'
  await put(f.g, [
    { entity: { eid }, doc: { title: copied } },
    { entity: { eid: project }, nofix: null },
  ])
  await f.replay()
  let [task] = await f.g.get([eid])
  let [entry] = await rows(f.g, 'entry')
  ok(String(comp(task, 'doc').title).startsWith('Fix tracker bug #'))
  ok(!String(comp(entry, 'content').body).includes(copied))
  let writes = f.commits.length
  await f.replay()
  equal(f.commits.length, writes)
  f.close()
})

let muted = await off()
await muted.replay()
test('a new box bug can be read with the command given to its task and knock', async () => {
  let [task] = await muted.g.get([taskEid(bug)])
  let [knock] = await rows(muted.g, 'knock')
  let tools = trackerTools(
    {},
    { source: 'yaks.app' },
    () => Promise.resolve(new Response(null, { status: 404 })),
  )
  for (let row of [task, knock]) {
    let body = String(comp(row, 'doc').body)
    let cmd = ok(body.match(/\bbug show (\S+) --source (\w+)`/))
    let answer = valueIn(
      await tools.bug_show({
        entity: row.entity,
        call: { args: { bug: cmd[1], source: cmd[2] } },
      }, muted.tracker),
    )
    equal(answer?.source, 'box')
    equal((answer?.rows as Bundle[])[0].entity.eid, bug)
  }
  muted.close()
})

let took = await fixture()
await took.replay()
let marked = took.trackerCommits.length
test('a started fixer marks its bug taken in the tracker, once', async () => {
  let [row] = await took.tracker.get([bug])
  let [task] = await took.g.get([taskEid(bug)])
  equal(comp(row, 'taken').task, task.entity.num ? undefined : task.entity.eid)
  await took.replay()
  await took.run()
  equal(took.trackerCommits.length, marked)
  took.close()
})

// An older tracker refuses the mark it doesn't know yet (a deploy in between).
let unmarked = await fixture()
let refusing = alone(unmarked.g, unmarked.config)
let refused = await (async () => {
  let [row] = await unmarked.tracker.get([bug])
  return refusing(row, url, () => Promise.reject(Error('no take door')))
})().then(() => undefined, (error: Error) => error.message)
test('a tracker refusing the taken mark never holds back the fixer', async () => {
  equal(refused, 'no take door')
  equal(await count(unmarked.g, 'fixer'), 1)
  await unmarked.replay()
  ok(comp((await unmarked.tracker.get([bug]))[0], 'taken'))
  unmarked.close()
})

let replayed = await fixture()
await replayed.run()
replayed.commits.length = 0
test('a second follower and a replay leave the box untouched', async () => {
  await replayed.run()
  await replayed.replay()
  equal(replayed.commits, [])
  equal(await count(replayed.g, 'task'), 1)
  equal(await count(replayed.g, 'knock'), 1)
  equal(await count(replayed.g, 'fixer'), 1)
  replayed.close()
})

// The knock tells whoever hears it whether a fixer is coming.
let says = {
  nofix: 'No fixer starts: automatic fixers are off.',
  cap: 'Its fixer starts when one of the 0 running ends.',
}
for (let gate of ['nofix', 'cap', 'cooldown'] as const) {
  let f = await fixture(gate == 'cap' ? { cap: 0 } : {})
  if (gate == 'nofix') {
    await put(f.g, [{ entity: { eid: project }, nofix: {} }])
  }
  if (gate == 'cooldown') {
    await put(f.g, [{
      entity: { eid: identityEid('old_fixer', [bug]) },
      fixer: { bug },
      session: {},
      exit: {},
    }])
  }
  f.commits.length = 0
  test(`the follower's ${gate} gate files the task without a fixer`, async () => {
    await f.run()
    equal(f.commits.length, 1)
    equal(await count(f.g, 'task'), 1)
    equal(await count(f.g, 'about'), 1)
    equal(await count(f.g, 'entry'), 0)
    let [task] = await rows(f.g, 'task')
    ok(!task.claim)
    let [knock] = await rows(f.g, 'knock')
    if (gate != 'cooldown') {
      ok(String(comp(knock, 'doc').body).endsWith(`\n\n${says[gate]}`))
    }
    f.close()
  })
}

// Completed work whose resolved bug came back.
let regression = async () => {
  let f = await fixture({ cooldown: 0 })
  await f.run()
  await put(f.g, [
    {
      entity: { eid: taskEid(bug) },
      completed: { at: '2026-10-02T00:00:02.000Z' },
    },
    { entity: (await rows(f.g, 'fixer'))[0].entity, exit: {} },
  ])
  await put(f.tracker, [
    { entity: { eid: bug }, resolved: { at: '2026-10-02T00:00:02.000Z' } },
    {
      entity: { eid: 'occurrence' },
      error: {
        fault: 'missing row',
        at: '2026-10-02T00:00:03.000Z',
        commit: 'b'.repeat(40),
      },
    },
  ])
  await group(f.tracker, 'occurrence')
  f.commits.length = 0
  return f
}

let regressed = await regression()
test('a tracker regression starts a new fixer on its completed task', async () => {
  await regressed.replay()
  equal(regressed.commits.length, 1)
  equal(await count(regressed.g, 'task'), 1)
  equal(await count(regressed.g, 'fixer'), 2)
  equal(await count(regressed.g, 'knock'), 2)
  let [task] = await rows(regressed.g, 'task')
  ok(!task.completed)
  let held = (await regressed.g.get([String(comp(task, 'claim').session)]))[0]
  equal(comp(held, 'fixer').bug, bug)
  regressed.close()
})

let dozing = await regression()
await put(dozing.g, [{
  entity: { eid: 'nap' },
  wake: {
    at: '2030-01-01T00:00:00Z',
    target: (await rows(dozing.g, 'fixer'))[0].entity.eid,
  },
}, {
  entity: (await rows(dozing.g, 'fixer'))[0].entity,
  exit: null,
  stop: {},
}])
test('a regression starts no fixer beside one waiting for a wake', async () => {
  await dozing.replay()
  equal(await count(dozing.g, 'fixer'), 1)
  dozing.close()
})

let restarted = await regression()
await restarted.replay()
restarted.commits.length = 0
test('a tracker regression starts its new fixer once', async () => {
  await restarted.replay()
  equal(restarted.commits, [])
  equal(await count(restarted.g, 'fixer'), 2)
  equal(await count(restarted.g, 'knock'), 2)
  restarted.close()
})

// A close that restores the completion a reopening undid, as an older
// resolution told after the regression does, names the same opening.
let restored = await regression()
await restored.replay()
await put(restored.g, [{
  entity: { eid: taskEid(bug) },
  completed: { at: '2026-10-02T00:00:02.000Z' },
}])
test('a reopening closed again with the completion it undid reopens without knocking twice', async () => {
  await restored.replay()
  ok(!(await restored.g.get([taskEid(bug)]))[0].completed)
  equal(await count(restored.g, 'knock'), 2)
  restored.close()
})

let done = await fixture({ cooldown: 0 })
await done.run()
await put(done.g, [{
  entity: { eid: taskEid(bug) },
  completed: { at: '2026-10-02T00:00:02.000Z' },
}])
await put(done.tracker, [{
  entity: { eid: bug },
  bug: { last: '2026-10-02T00:00:03.000Z' },
}])
done.commits.length = 0
test('a completed task waits for a regression, not another occurrence', async () => {
  await done.run()
  equal(done.commits, [])
  done.close()
})

let retry = await off({}, true)
retry.breakBox(true)
let retryWatch = retry.config.open!(url)
test('the service retries an unwritable box without another tracker event', async () => {
  let waits = 0
  let stop = new AbortController()
  await service(retry.host, {
    ...retry.config,
    open: () => retryWatch,
    wait: async () => {
      if (++waits == 1) {
        equal(
          await retry.g.get([
            taskEid(bug),
            edgeEid(taskEid(bug), 'about', bug),
          ]),
          [],
        )
        retry.breakBox(false)
      } else stop.abort()
    },
  }, stop.signal)
  equal(retry.errors.length, 1)
  let saved = await retry.g.get([
    taskEid(bug),
    edgeEid(taskEid(bug), 'about', bug),
  ])
  equal(saved.length, 2)
  ok(saved.some((row) => row.task))
  ok(saved.some((row) => row.about))
  retry.close()
})

let flood = await off()
let gone = [1, 2, 3].map((n) => identityEid('bug', [`gone ${n}`]))
await put(
  flood.tracker,
  gone.map((eid, i) => ({
    entity: { eid },
    bug: { fault: eid, hits: 1, last: '2026-10-02T00:00:01.000Z' },
    doc: { title: 'Gone' },
    ...i == 0 ? {} : { resolved: {} },
  })),
)
// Every entity the passes read, which names each bug's work.
let floodRead: string[] = []
let floodGraph = flood.g
let watchedFlood = Object.create(floodGraph, {
  get: {
    value: (eids: string[], ...rest: never[]) => (
      floodRead.push(...eids), floodGraph.get(eids, ...rest)
    ),
  },
})
let floodHits = 7
let floodStop = new AbortController()
await service({ ...flood.host, graph: watchedFlood }, {
  ...flood.config,
  now: () => 0,
  wait: async (ms) => {
    if (ms != 60_000) return
    if (++floodHits == 12) return floodStop.abort()
    await put(flood.tracker, [{
      entity: { eid: bug },
      bug: { hits: floodHits },
    }])
  },
}, floodStop.signal)
let asked = (b: string) => floodRead.filter((eid) => eid == taskEid(b)).length
// The completed replay is the fixture; timed checks inspect its observations.
flood.close()
test('new reports replay only their own bugs, and closed bugs cost no read', () => {
  equal(gone.map(asked), [2, 0, 0])
  equal(asked(bug), 6)
})

let outage = await off()
test('the service resumes when a tracker is available again', async () => {
  let opens = 0, waits = 0, closed = 0
  let stop = new AbortController()
  await service(outage.host, {
    ...outage.config,
    open: (address) => {
      equal(address, url)
      if (++opens == 1) throw new Error('tracker is down')
      let watch = outage.config.open!(address)
      return {
        ...watch,
        close: () => {
          closed++
          watch.close()
        },
      }
    },
    wait: () => {
      if (++waits == 2) stop.abort()
      return Promise.resolve()
    },
  }, stop.signal)
  equal(outage.errors.length, 1)
  equal(closed, 1)
  equal(await count(outage.g, 'task'), 1)
  equal(await count(outage.g, 'fixer'), 0)
  outage.close()
})

// The service over `f`'s tracker, whose `door` fails by `failure` on the
// passes in `down` (the first is 1), `passes` passes a minute apart on a test
// clock, `between` run after the first: what it reported, as `step: error`,
// and logged.
let blips = async (
  f: Awaited<ReturnType<typeof fixture>>,
  door: 'get' | 'mutate',
  down: number[],
  passes: number,
  between: () => unknown = () => {},
  failure = () => Error('the tracker answered 503'),
) => {
  let time = clock(), pass = 1, reports: string[] = [], logs: string[] = []
  let stop = new AbortController()
  await service({
    graph: f.g,
    report: (error, context) =>
      void reports.push(`${context?.tags?.step}: ${error}`),
  }, {
    ...f.config,
    now: time.now,
    log: (line) => void logs.push(line),
    open: (at) => {
      let watch = f.config.open!(at)
      let through = watch[door] as (...args: unknown[]) => Promise<Bundle[]>
      watch[door] = (...args: unknown[]) =>
        down.includes(pass) ? Promise.reject(failure()) : through(...args)
      return watch
    },
    wait: async () => {
      await tick()
      if (pass == 1) await between()
      await time.advance(60_000)
      if (++pass > passes) stop.abort()
    },
  }, stop.signal)
  f.close()
  return { reports, logs }
}
let marking = await fixture()
let markBlip = await blips(marking, 'mutate', [1, 2], 3)
let reading = await off()
let readBlip = await blips(
  reading,
  'get',
  [2, 3],
  4,
  () => put(reading.tracker, [{ entity: { eid: bug }, resolved: {} }]),
)
test('a blip in a mark or a read by id reports at once, once, and recovers', async () => {
  let once = (step: string, ms: number) => ({
    reports: [`${step}: Error: the tracker answered 503`],
    logs: [
      `@yaks/heal — ${step} of ${url} succeeds again after ${ms} ms of Error: the tracker answered 503`,
    ],
  })
  equal(markBlip, once('mark', 120_000))
  ok(comp((await marking.tracker.get([bug]))[0], 'taken'))
  equal(readBlip, once('read by id', 120_000))
  ok((await reading.g.get([taskEid(bug)]))[0].completed)
})

// A tracker that could not answer for now is a line until it has not
// answered for OUTAGE (five passes here), then reported once.
let unanswered = async (down: number[]) => {
  let f = await off()
  return await blips(
    f,
    'get',
    down,
    down.length + 2,
    () => put(f.tracker, [{ entity: { eid: bug }, resolved: {} }]),
    () => new Unavailable('Remote tracker did not answer in time'),
  )
}
let late = 'Error: Remote tracker did not answer in time'
let lines = (ms: number) => [
  `@yaks/heal — read by id of ${url}: ${late}; the next pass asks again`,
  `@yaks/heal — read by id of ${url} succeeds again after ${ms} ms of ${late}`,
]
let brief = await unanswered([2, 3, 4])
let long = await unanswered([2, 3, 4, 5, 6, 7])
test('a read by id the tracker could not answer is logged, and reported once it lasts OUTAGE', () => {
  equal(brief, { reports: [], logs: lines(180_000) })
  equal(long, {
    reports: [
      `read by id: Error: ${url} has not answered read by id for 300000 ms`,
    ],
    logs: lines(360_000),
  })
})

let migrated = await fixture()
let old = identityEid('task', ['old bug task'])
await put(migrated.g, [{
  entity: { eid: old },
  task: {},
  doc: { title: 'Old work' },
  filed: { project: other },
}, link(old, 'about', bug)])
test('the follower reuses a task already linked to its tracker bug', async () => {
  await migrated.replay()
  equal(await count(migrated.g, 'task'), 1)
  ok((await migrated.g.get([old]))[0].claim)
  migrated.close()
})

// A letter's task that names the bug, as @yaks/mail files it.
let lettered = async (extra: Record<string, unknown> = {}) => {
  let f = await fixture()
  await put(f.g, [
    { entity: { eid: old }, task: {}, filed: { project: other }, ...extra },
    link(old, 'about', bug),
  ])
  return f
}
let thread = '4c1de0b7-52a4-4f0e-8d63-7a90b1c2d3e4'
let briefed = await lettered()
let feedback = identityEid('mail', ['feedback'])
await put(briefed.g, [{
  entity: { eid: feedback },
  mail: { from: 'app@bot.example', to: 'help@bot.example', verified: true },
  doc: { title: 'feedback', body: `It broke.\n\n—\nthread \`${thread}\`` },
}, link(old, 'about', feedback)])
await briefed.replay()
test("a fixer's brief names the support thread waiting on its bug", async () => {
  let asks = (await rows(briefed.g, 'entry')).filter((row) =>
    String(comp(row, 'content')?.body).includes(thread)
  )
  equal(asks.length, 1)
  briefed.close()
})
let worker = identityEid('session', ['letter worker'])
let heldLetter = await lettered({ claim: { session: worker } })
await put(heldLetter.g, [{ entity: { eid: worker }, session: {}, process: {} }])
test("no fixer starts beside the agent working a letter's task about the bug", async () => {
  await heldLetter.replay()
  equal(await count(heldLetter.g, 'task'), 1)
  equal(await count(heldLetter.g, 'fixer'), 0)
  heldLetter.close()
})
let dropped = await lettered({ cancelled: {} })
test("a cancelled letter's task leaves the bug to a task and fixer of its own", async () => {
  await dropped.replay()
  let [own] = await dropped.g.get([taskEid(bug)])
  ok(own.task && own.claim)
  equal(await count(dropped.g, 'fixer'), 1)
  dropped.close()
})

// A follow-up's letter can file its task after the bug it names was closed.
for (let closing of ['resolved', 'archived']) {
  let f = await off()
  await put(f.tracker, [{
    entity: { eid: bug },
    [closing]: { at: '2026-10-02T00:00:02.000Z' },
  }])
  let file = (eid: string, at: string) =>
    put(f.g, [
      { entity: { eid }, task: {}, created: { at } },
      link(eid, 'about', bug),
    ])
  let ended = async (eid: string) => {
    let [row] = await f.g.get([eid])
    return !!(row.completed || row.cancelled)
  }
  await file(old, '2026-10-02T00:00:03.000Z')
  await f.replay()
  let after = await ended(old)
  await put(f.tracker, [{
    entity: { eid: bug },
    [closing]: { at: '2026-10-02T00:00:04.000Z' },
  }])
  await f.replay()
  let later = await ended(old)
  f.close()
  test(`a letter's task filed after its bug was ${closing} waits for its holder or a later closing`, () => {
    equal([after, later], [false, true])
  })
}

// The transport uses the graph's API and sync's socket pairs, with no network.
let remote = async (unstamped = false, hearing?: Clock) => {
  let f = await off({}, unstamped)
  let unavailable = false, lose = false, posts = 0
  let time = clock()
  let pending: Fake[] = []
  let socket: Fake
  let next = pair()
  let request = new Request(`${url}/ws`, {
    headers: { upgrade: 'websocket' },
  })
  let response = new Response(null, { status: 101 })
  let opened = Promise.resolve()
  let frames: (() => void)[] = []
  let wake = () => {}
  let handler = api({
    graph: f.tracker,
    subs: subscriptions(f.tracker),
    upgrade: () => ({
      socket: pending.shift()!,
      response,
    }),
    socketTimer: () => {},
  })
  let prepare = () => {
    let halves = next
    let send = halves.server.send
    halves.server.send = (data) => {
      frames.push(() => send(data))
      wake()
    }
    pending.push(halves.server)
    let upgraded = Promise.resolve(handler(request))
    return { halves, upgraded }
  }
  let prepared = prepare()
  let watch = track(url, {
    fetch: async (request) => {
      if (unavailable) throw new Error('tracker is down')
      if (new URL(request.url).pathname == '/apply') posts++
      let answer = await handler(request)
      if (lose) throw new Error('acknowledgement lost')
      return answer
    },
    connect: () => {
      let { halves, upgraded } = prepared
      socket = halves.client
      // Only transport assembly is prepared; opening the connection still
      // sends the real query through the API and replaces replica membership.
      opened = upgraded.then(() => {
        halves.server.emit('open')
        halves.client.emit('open')
      })
      return socket
    },
    time: time.now,
    timer: (fn, ms) => void time.after(ms, fn),
    wait: 1,
    clock: hearing,
    report: (trouble) => {
      f.errors.push(trouble)
    },
  })
  let drain = async (done: () => boolean) => {
    let stop = watch.subscribe(() => wake())
    try {
      while (true) {
        let moved = new Promise<void>((resolve) => wake = resolve)
        while (frames.length) frames.shift()!()
        if (done()) return
        await moved
      }
    } finally {
      stop()
      wake = () => {}
    }
  }
  let ready = async () => {
    await opened
    await drain(() => watch.ready)
  }
  // A read by id through the API, its frames delivered as they come.
  let ask = async (eids: string[]) => {
    let done = false
    let answer = watch.get(eids).finally(() => {
      done = true
      wake()
    })
    await drain(() => done)
    return answer
  }
  await ready()
  return {
    ...f,
    watch,
    ready,
    ask,
    /** what the tracker said, heard */
    hear: async () => {
      for (let i = 0; i < 10; i++) {
        while (frames.length) frames.shift()!()
        await Promise.resolve()
      }
    },
    posts: () => posts,
    down: (value: boolean) => unavailable = value,
    lose: (value = true) => lose = value,
    drop: () => {
      socket.close()
      next = pair()
      prepared = prepare()
    },
    reconnect: () => time.advance(1),
  }
}

let offline = await remote()
offline.drop()
test('a disconnected tracker answer cannot file its cached bugs', async () => {
  ok(!offline.watch.ready)
  equal(offline.watch.value.length, 1)
  await service(offline.host, { ...offline.config, open: () => offline.watch })
  equal(await count(offline.g, 'task'), 0)
  equal(offline.commits, [])
  offline.close()
})

let reconnected = await remote(true)
reconnected.drop()
let replacement = identityEid('bug', ['another failure'])
await put(reconnected.tracker, [
  { entity: { eid: bug }, resolved: {} },
  {
    entity: { eid: replacement },
    bug: { fault: 'another failure', hits: 1 },
    doc: { title: 'Another failure' },
  },
])
let reconnectMembers = await reconnected.tracker.read(
  '.bug.status=open ?doc ?regressed',
)
await reconnected.reconnect()
await reconnected.ready()
let [reconnectResolved] = await reconnected.ask([bug])
reconnected.watch.close()
reconnected.close()
test('the headless tracker reconnect replaces stale query membership', () => {
  equal(reconnectMembers.map((row) => row.entity.eid), [replacement])
  equal(reconnected.watch.value.map((row) => row.entity.eid), [replacement])
})
test('a bug resolved while disconnected is read by id with its mark', () => {
  ok(reconnectResolved.resolved)
})

// A read by id has 30 s of time this thread could hear the tracker in. A
// stall (a long synchronous call, a starved CPU) runs its timers before the
// answer that waited beside them, and counts nothing.
let hand = () => {
  let now = 0, due = new Set<[number, () => void]>()
  let run = (to: number) => {
    now = to
    for (let one of [...due].filter(([at]) => at <= to)) {
      due.delete(one)
      one[1]()
    }
  }
  let time: Clock = {
    now: () => now,
    after: (ms, fn) => {
      let one: [number, () => void] = [now + ms, fn]
      due.add(one)
      return () => due.delete(one)
    },
  }
  return {
    time,
    run,
    beats: (n: number) => {
      for (let i = 0; i < n; i++) run(now + 1000)
    },
  }
}
for (
  let [stall, beats, answered] of [
    [0, 0, true],
    [40_000, 0, true], // heard as soon as the thread runs again
    [600_000, 29, true],
    [0, 30, false], // the tracker said nothing in 30 s
    [40_000, 31, false],
  ] as const
) {
  test(`a read by id after a ${stall / 1000} s stall and ${beats} s more is ${answered ? 'answered' : 'failed'}`, async () => {
    let t = hand()
    let r = await remote(false, t.time)
    let got = r.watch.get([bug]).then((rows) => rows.length == 1, () => false)
    t.run(stall)
    t.beats(beats)
    await r.hear()
    equal(await got, answered)
    r.watch.close()
    r.close()
  })
}

// Completed work whose bug regressed inside the fixer's cooldown.
let cooling = async () => {
  let f = await fixture()
  await f.run()
  await put(f.g, [
    {
      entity: { eid: taskEid(bug) },
      completed: { at: '2026-10-02T00:00:02.000Z' },
    },
    { entity: (await rows(f.g, 'fixer'))[0].entity, exit: {} },
  ])
  await put(f.tracker, [{
    entity: { eid: bug },
    regressed: { at: '2026-10-02T00:00:03.000Z' },
  }])
  f.commits.length = 0
  return f
}

let cooled = await cooling()
test('cooldown leaves regressed work open and announces it', async () => {
  await cooled.run()
  equal(cooled.commits.length, 1)
  ok(!(await cooled.g.get([taskEid(bug)]))[0].completed)
  equal(await count(cooled.g, 'knock'), 2)
  ok(
    (await rows(cooled.g, 'knock')).some((k) =>
      String(comp(k, 'doc').body).endsWith(
        '\n\nIts fixer starts once the last one for it has cooled down.',
      )
    ),
  )
  cooled.close()
})

let cooldown = await cooling()
test('a later pass past the cooldown requests the regressed work its fixer', async () => {
  await service(cooldown.host, { ...cooldown.config, cooldown: 0 })
  equal(await count(cooldown.g, 'fixer'), 2)
  ok(!(await cooldown.g.get([taskEid(bug)]))[0].completed)
  cooldown.close()
})

for (
  let [bugMark, taskMark] of [
    ['resolved', 'completed'],
    ['archived', 'cancelled'],
  ]
) {
  let f = await remote()
  await f.replay()
  await put(f.tracker, [{
    entity: { eid: bug },
    [bugMark]: { at: '2026-10-02T00:00:02.000Z' },
  }])
  await f.ready()
  let [row] = await f.ask([bug])
  test(`a tracker ${bugMark} bug leaves the headless answer, and its mark read by id closes its task`, async () => {
    equal(f.watch.value, [])
    ok(row[bugMark])
    await alone(f.g)(row, url, f.watch.mutate)
    ok((await f.g.get([taskEid(bug)]))[0][taskMark])
    f.watch.close()
    f.close()
  })
}

// Tracker marks close existing work without requesting another fixer.
for (
  let [bugMark, taskMark] of [
    ['resolved', 'completed'],
    ['archived', 'cancelled'],
  ]
) {
  let f = await fixture()
  await f.replay()
  let reason = bugMark == 'archived' ? { reason: "the app's own code" } : {}
  await put(f.tracker, [{
    entity: { eid: bug },
    [bugMark]: { at: '2026-10-02T00:00:02.000Z', ...reason },
  }])
  f.commits.length = 0
  f.trackerCommits.length = 0
  test(`a tracker ${bugMark} mark closes its task once`, async () => {
    await f.replay()
    await f.replay()
    let [task] = await f.g.get([taskEid(bug)])
    equal(comp(task, taskMark)[bugMark], '2026-10-02T00:00:02.000Z')
    ok(comp(task, taskMark).at != comp(task, taskMark)[bugMark])
    equal(comp(task, taskMark).reason, reason.reason)
    equal(f.commits.length, 1)
    equal(f.trackerCommits, [])
    equal(await count(f.g, 'fixer'), 1)
    f.close()
  })

  let empty = await fixture()
  await put(empty.tracker, [{ entity: { eid: bug }, [bugMark]: {} }])
  empty.trackerCommits.length = 0
  test(`a tracker ${bugMark} bug without work creates no task`, async () => {
    await empty.replay()
    equal(empty.commits, [])
    equal(empty.trackerCommits, [])
    empty.close()
  })
}

let resumed = await fixture()
await resumed.replay()
await put(resumed.tracker, [{
  entity: { eid: bug },
  resolved: { at: '2026-10-02T00:00:02.000Z' },
}])
await resumed.replay()
await put(resumed.g, [{
  entity: { eid: taskEid(bug) },
  completed: null,
  started: { at: '2026-10-02T00:00:03.000Z' },
}])
test('work resumed after a resolution stays open until a later resolution', async () => {
  await resumed.replay()
  await resumed.replay()
  ok(!(await resumed.g.get([taskEid(bug)]))[0].completed)
  await put(resumed.tracker, [{
    entity: { eid: bug },
    resolved: { at: '2026-10-02T00:00:04.000Z' },
  }])
  await resumed.replay()
  equal(
    comp((await resumed.g.get([taskEid(bug)]))[0], 'completed').resolved,
    '2026-10-02T00:00:04.000Z',
  )
  equal(await count(resumed.g, 'fixer'), 1)
  resumed.close()
})

// The bug came back after its resolution and before the box completed its task,
// so the regression is older than the completion and newer than the resolution.
let between = await fixture()
await between.replay()
await put(between.tracker, [{
  entity: { eid: bug },
  resolved: { at: '2026-10-02T00:00:02.000Z' },
}])
await between.replay()
let [closedLate] = await between.g.get([taskEid(bug)])
await put(between.tracker, [{
  entity: { eid: bug },
  resolved: null,
  regressed: { at: '2026-10-02T00:00:03.000Z' },
}])
await between.replay()
let [cameBack] = await between.g.get([taskEid(bug)])
between.close()
test("a regression older than its task's completion still reopens the task", () => {
  ok(String(comp(closedLate, 'completed').at) > '2026-10-02T00:00:03.000Z')
  ok(!cameBack.completed)
})

let archiveDone = await off()
let linkedTask = identityEid('task', ['linked completed work'])
await put(archiveDone.g, [{
  entity: { eid: linkedTask },
  task: {},
  created: { at: '2026-10-02T00:00:00.000Z' },
  completed: { at: '2026-10-02T00:00:01.000Z' },
}, link(linkedTask, 'about', bug)])
await put(archiveDone.tracker, [{ entity: { eid: bug }, archived: {} }])
archiveDone.trackerCommits.length = 0
test('tracker archival cancels completed work linked under an older task id', async () => {
  await archiveDone.replay()
  let [task] = await archiveDone.g.get([linkedTask])
  ok(task.cancelled && !task.completed)
  equal(archiveDone.trackerCommits, [])
  equal(await count(archiveDone.g, 'task'), 1)
  archiveDone.close()
})

let closeRetry = await off()
await closeRetry.replay()
await put(closeRetry.tracker, [{ entity: { eid: bug }, resolved: {} }])
closeRetry.breakBox(true)
await throws(closeRetry.replay, 'box is unwritable')
closeRetry.breakBox(false)
test('a failed task closure retries the tracker resolution', async () => {
  ok(!(await closeRetry.g.get([taskEid(bug)]))[0].completed)
  await closeRetry.replay()
  ok((await closeRetry.g.get([taskEid(bug)]))[0].completed)
  closeRetry.close()
})

let trackerCycle = await fixture({ cooldown: 0 })
await trackerCycle.replay()
await put(trackerCycle.g, [{
  entity: (await rows(trackerCycle.g, 'fixer'))[0].entity,
  exit: {},
}])
await put(trackerCycle.tracker, [{
  entity: { eid: bug },
  resolved: { at: '2026-10-02T00:00:02.000Z' },
}])
await trackerCycle.replay()
await put(trackerCycle.tracker, [{
  entity: { eid: 'tracker-cycle-occurrence' },
  error: {
    fault: 'missing row',
    at: '2026-10-02T00:00:03.000Z',
    commit: 'd'.repeat(40),
  },
}])
await group(trackerCycle.tracker, 'tracker-cycle-occurrence')
test('a regression reopens work closed by a tracker resolution', async () => {
  await trackerCycle.replay()
  ok(!(await trackerCycle.g.get([taskEid(bug)]))[0].completed)
  equal(await count(trackerCycle.g, 'task'), 1)
  equal(await count(trackerCycle.g, 'fixer'), 2)
})
test('replaying a reopened regression does not file another fixer', async () => {
  await trackerCycle.replay()
  equal(await count(trackerCycle.g, 'task'), 1)
  equal(await count(trackerCycle.g, 'fixer'), 2)
  trackerCycle.close()
})

let owing = await off()
await owing.replay()
let letter = identityEid('mail', ['a letter'])
let answering = identityEid('task', ['answer the letter'])
await put(owing.g, [
  { entity: { eid: letter }, doc: { title: 'A letter' } },
  { entity: { eid: answering }, task: {} },
  link(answering, 'about', letter),
])
test("open work about the box's own rows is asked of no tracker", async () => {
  equal(await owed(owing.g), [bug])
  owing.close()
})

// Terminal work is the durable receipt for a tracker mark, across service runs.
let finished = async (mark: string) => {
  let f = await off()
  await f.run()
  await put(f.g, [{
    entity: { eid: taskEid(bug) },
    [mark]: { at: '2026-10-02T00:00:02.000Z' },
  }])
  f.commits.length = 0
  f.trackerCommits.length = 0
  return f
}

// A task's state never marks its bug: only an act on the bug archives it.
let cancelledWork = await finished('cancelled')
test('a cancelled task leaves its tracker bug open', async () => {
  await cancelledWork.run()
  equal(cancelledWork.trackerCommits, [])
  equal(comp((await cancelledWork.tracker.get([bug]))[0], 'bug').status, 'open')
  equal(cancelledWork.commits, [])
  cancelledWork.close()
})

// An open bug brings back work set aside: a hit after its task was cancelled
// reopens the task, tells of it and starts a fixer.
let hitAgain = await fixture({ cooldown: 0 })
await hitAgain.replay()
await put(hitAgain.g, [
  { entity: (await rows(hitAgain.g, 'fixer'))[0].entity, exit: {} },
  {
    entity: { eid: taskEid(bug) },
    cancelled: { at: '2026-10-02T00:00:02.000Z' },
  },
  {
    entity: (await rows(hitAgain.g, 'fixer'))[0].entity,
    created: { at: '2026-10-02T00:00:02.000Z' },
  },
])
await hitAgain.replay()
test('a cancelled task stays cancelled until its bug hits again', async () => {
  ok((await hitAgain.g.get([taskEid(bug)]))[0].cancelled)
  equal(await count(hitAgain.g, 'fixer'), 1)
})
await put(hitAgain.tracker, [{
  entity: { eid: bug },
  bug: { hits: 8, last: '2026-10-02T00:00:03.000Z' },
}])
test('a bug hitting after its task was cancelled reopens the task with a fixer', async () => {
  await hitAgain.replay()
  ok(!(await hitAgain.g.get([taskEid(bug)]))[0].cancelled)
  equal(await count(hitAgain.g, 'task'), 1)
  equal(await count(hitAgain.g, 'knock'), 2)
  equal(await count(hitAgain.g, 'fixer'), 2)
  await hitAgain.replay()
  equal(await count(hitAgain.g, 'fixer'), 2)
  hitAgain.close()
})

// A resolution is explained by whoever resolves the bug; completed work has
// no explanation to give, so its bug stays open until one is written.
let completedWork = await finished('completed')
test("a completed task leaves its tracker bug open for the fixer's explained resolution", async () => {
  await completedWork.run()
  equal(completedWork.trackerCommits, [])
  equal(comp((await completedWork.tracker.get([bug]))[0], 'bug').status, 'open')
  completedWork.close()
})

let cancelledLater = await finished('completed')
await cancelledLater.run()
await put(cancelledLater.g, [{
  entity: { eid: taskEid(bug) },
  completed: null,
  cancelled: {},
}])
cancelledLater.trackerCommits.length = 0
test('cancelling completed work leaves its bug open', async () => {
  await cancelledLater.run()
  equal(cancelledLater.trackerCommits, [])
  ok(!(await cancelledLater.tracker.get([bug]))[0].archived)
  cancelledLater.close()
})

// A bug resolved after its work was filed: between two passes of one
// follower, or while none ran. Either way the follower reads it by id.
for (let between of [true, false]) {
  let f = await off()
  let resolve = () =>
    put(f.tracker, [{
      entity: { eid: bug },
      resolved: { at: '2026-10-02T00:00:02.000Z' },
    }])
  if (!between) await f.run().then(resolve)
  let stop = new AbortController(), waits = 0
  let task = async () => (await f.g.get([taskEid(bug)]))[0]
  await service(f.host, {
    ...f.config,
    // The tracker's answer moves a moment after the write: pass until then.
    wait: async () => {
      await tick()
      if (between && ++waits == 1) await resolve()
      else if (!between || waits > 20 || (await task()).completed) stop.abort()
    },
  }, stop.signal)
  let [completed] = [comp(await task(), 'completed')]
  f.close()
  test(`a bug resolved ${between ? 'between passes' : 'while no follower ran'} completes its work, keeping its time and naming nobody`, () => {
    let { at, ...rest } = completed
    ok(at)
    equal(rest, { resolved: '2026-10-02T00:00:02.000Z' })
  })
}

test('a held history read does not delay a new open bug’s task', async () => {
  let f = await off()
  await f.run()
  await put(f.tracker, [{ entity: { eid: bug }, resolved: {} }])
  let stop = new AbortController()
  let held = false
  let release = Promise.withResolvers<void>()
  let newer = identityEid('bug', ['file while history is held'])
  let running = service(f.host, {
    ...f.config,
    open: (address) => {
      let watch = f.config.open!(address)
      let get = watch.get
      watch.get = async (eids) => {
        if (eids.includes(bug)) {
          held = true
          await release.promise
        }
        return await get(eids)
      }
      return watch
    },
    wait: (ms) =>
      ms <= 1000
        ? Promise.resolve()
        : new Promise<void>((resolve) =>
          stop.signal.addEventListener('abort', () => resolve(), { once: true })
        ),
  }, stop.signal)
  let task = async (eid: string) => (await f.g.get([taskEid(eid)]))[0]
  try {
    await until(() => held)
    await put(f.tracker, [{
      entity: { eid: newer },
      bug: { fault: 'new failure', hits: 1 },
    }])
    await until(async () => !!(await task(newer))?.task)
    ok(!(await task(bug)).completed)
    release.resolve()
    await until(async () => !!(await task(bug)).completed)
  } finally {
    stop.abort()
    release.resolve()
    await running
    f.close()
  }
})

let heldRegression = await fixture({ cooldown: 0, cap: 0 })
await heldRegression.run()
await put(heldRegression.g, [{
  entity: { eid: taskEid(bug) },
  completed: { at: '2026-10-02T00:00:02.000Z' },
}])
await put(heldRegression.tracker, [{
  entity: { eid: bug },
  regressed: { at: '2026-10-02T00:00:03.000Z' },
}])
heldRegression.trackerCommits.length = 0
test('a fixer gate reopens regressed work and announces its bug', async () => {
  await heldRegression.run()
  equal(heldRegression.trackerCommits, [])
  ok(!(await heldRegression.g.get([taskEid(bug)]))[0].completed)
  equal(await count(heldRegression.g, 'knock'), 2)
  heldRegression.close()
})

let ordered = await off()
test('the platform tracker is followed first, then each space tracker it lists', async () => {
  let opened: string[] = []
  await service(ordered.host, {
    ...ordered.config,
    remote: { url: 'https://tracker.example' },
    spaces: () => Promise.resolve(['s']),
    open: (at, scope) => {
      opened.push(scope ? `${at} ${scope}` : at)
      return { ...ordered.config.open!(at), value: [] }
    },
  })
  equal(opened, [PLATFORM, `${PLATFORM} s`, url])
  ordered.close()
})

// The body of the platform bug's task, filed by a follower that knows which
// trackers have a web of their own.
let platform = async (trackers: string[], scope?: string) => {
  let f = await off({ trackers })
  let [row] = await f.tracker.get([bug])
  let reconcile = alone(f.g, f.config)
  return async () => {
    await reconcile(row, PLATFORM, (rows) => put(f.tracker, rows), scope)
    let [task] = await f.g.get([taskEid(bug)])
    f.close()
    return String(comp(task, 'doc').body)
  }
}

let withWeb = await platform([url])
test("a platform bug's task links its page on the tracker web", async () => {
  ok((await withWeb()).includes(`(${url}/?.bug&side=yaks.app&bug=${bug})`))
})

let noWeb = await platform([])
test("with no tracker web, a platform bug's task names the command that reads it", async () => {
  ok((await noWeb()).includes(`yak bug show ${bug} --source yaks.app`))
})

let inSpace = await platform([url], 's')
let noWebInSpace = await platform([], 's')
test("a space bug's task links its page in that space's tracker, or names its scope in the command that reads it", async () => {
  ok(
    (await inSpace()).includes(
      `(${url}/?.bug&side=yaks.app&scope=s&bug=${bug})`,
    ),
  )
  ok(
    (await noWebInSpace()).includes(
      `yak bug show ${bug} --source yaks.app --scope s`,
    ),
  )
})

let held = await off()
test("until the platform's first poll settles, no other tracker's bug takes a slot", async () => {
  let listeners: ((bundles: Bundle[]) => void)[] = []
  let polled = { ready: false }
  let stop = new AbortController()
  let before = -1, waits = 0
  await service(held.host, {
    ...held.config,
    remote: { url: 'https://tracker.example' },
    spaces: () => Promise.resolve([]),
    open: (at) =>
      at == 'yaks.app'
        ? {
          query: '.bug',
          value: [] as Bundle[],
          get ready() {
            return polled.ready
          },
          subscribe: (fn: (bundles: Bundle[]) => void) => (
            listeners.push(fn), () => {}
          ),
          close: () => {},
          mutate: (rows: Bundle[]) => Promise.resolve(rows),
          get: () => Promise.resolve([]),
        }
        : held.config.open!(at),
    wait: async () => {
      if (++waits == 1) {
        before = await count(held.g, 'task')
        polled.ready = true
        for (let fn of listeners) fn([])
      } else if (await count(held.g, 'task') > 0 || waits > 20) stop.abort()
    },
  }, stop.signal)
  equal(before, 0)
  equal(await count(held.g, 'task'), 1)
  held.close()
})

// Native fixers have no per-session process. Their transcript alone keeps a
// slot after the managed startup window and releases it at a terminal stop.
let nativeCase = async (ended: boolean, recent = false, minutes?: number) => {
  let f = await fixture({ cap: 1 })
  let holder = crypto.randomUUID()
  let created = recent || minutes != null
    ? new Date(Date.now() - (minutes ?? 0) * 60_000).toISOString()
    : '2026-01-01T00:00:00.000Z'
  await put(f.g, [
    {
      entity: { eid: holder },
      session: {},
      native: {},
      fixer: { bug },
      created: { at: created },
    },
    {
      entity: { eid: crypto.randomUUID() },
      entry: { session: holder },
      content: { body: 'Fix this bug' },
      using: { provider, model },
      created: { at: minutes == null ? '2026-01-01T00:00:00.000Z' : created },
    },
    ...(ended
      ? [{
        entity: { eid: crypto.randomUUID() },
        entry: { session: holder },
        stop: {},
      }]
      : []),
  ])
  return { f, holder }
}
let nativeRunning = await nativeCase(false, false, 10)
await put(nativeRunning.f.g, [{
  entity: { eid: nativeRunning.holder },
  fixer: { bug: identityEid('bug', ['another-bug']) },
}])
test('a native fixer still holds the cap after five minutes without a process', async () => {
  let { f } = nativeRunning
  await f.replay()
  equal(await count(f.g, 'fixer'), 1)
  ok(!(await f.g.get([taskEid(bug)]))[0].claim)
  f.close()
})
let overdue = await nativeCase(false, false, 91)
await put(overdue.f.g, [{
  entity: { eid: overdue.holder },
  fixer: { bug: identityEid('bug', ['another-bug']) },
}])
test('a fixer 90 minutes into one request gives up its slot, works on, and is told once', async () => {
  let { f, holder } = overdue
  await f.replay()
  await f.replay()
  equal(await count(f.g, 'fixer'), 2)
  let [row] = await f.g.get([holder])
  ok(!row.stop && !comp(row, 'session')?.ended)
  let told = (await rows(f.g, 'entry')).filter((e) => e.notice)
  equal(told.map((e) => comp(e, 'entry').session), [holder])
  f.close()
})
let woken = await nativeCase(false, false, 91)
await put(woken.f.g, [{
  entity: { eid: woken.holder },
  fixer: { bug: identityEid('bug', ['another-bug']) },
}, {
  entity: { eid: crypto.randomUUID() },
  entry: { session: woken.holder },
  content: { body: 'A new deployment went live' },
  using: { provider, model },
  created: { at: new Date().toISOString() },
}])
test('a new request to a fixer begins its hold again', async () => {
  let { f } = woken
  await f.replay()
  equal(await count(f.g, 'fixer'), 1)
  f.close()
})
let theirs = await nativeCase(false)
await put(theirs.f.g, [{
  entity: { eid: theirs.holder },
  fixer: { bug: identityEid('bug', ['another-bug']) },
  created: { by: project },
}])
test('a fixer somebody made holds none of heal’s slots', async () => {
  let { f } = theirs
  await f.replay()
  equal(await count(f.g, 'fixer'), 2)
  f.close()
})
// The tracker answers first the bug a fixer was already spent on.
let turns = await off({ cap: 1 })
let untried = identityEid('bug', ['untried'])
await put(turns.tracker, [{
  entity: { eid: untried },
  bug: { fault: 'untried', hits: 1, last: '2026-10-02T00:00:01.000Z' },
  doc: { title: 'untried' },
}])
await turns.run()
await put(turns.g, [{ entity: { eid: project }, nofix: null }, {
  entity: { eid: crypto.randomUUID() },
  session: {},
  fixer: { bug },
  exit: {},
  created: { at: '2026-10-02T00:00:02.000Z' },
}])
test('a bug no fixer has had takes the slot before one that had its turn', async () => {
  await turns.run()
  let tasks = await turns.g.get([taskEid(bug), taskEid(untried)])
  equal(tasks.map((task) => !!task.claim), [false, true])
  turns.close()
})
// Bugs in the order the tracker answers them, and which of them has a fixer.
let queued = async (
  cap: number,
  bugs: Record<string, Comp>,
  look?: (fixers: Bundle[]) => void,
) => {
  let f = await off({ cap })
  let eids = Object.fromEntries(
    Object.keys(bugs).map((name) => [name, identityEid('bug', [name])]),
  )
  await put(f.tracker, [
    { entity: { eid: bug }, archived: {} },
    ...Object.entries(bugs).map(([name, { account: _, ...more }]) => ({
      entity: { eid: eids[name] },
      bug: { fault: name, hits: 1, ...more },
    })),
    ...Object.entries(bugs).filter(([, b]) => b.account).map(([name, b]) => ({
      entity: { eid: crypto.randomUUID() },
      error: {
        bug: eids[name],
        at: '2026-10-02T00:00:01.000Z',
        message: name,
        tags: { account: String(b.account) },
      },
    })),
  ])
  await put(f.g, [{ entity: { eid: project }, nofix: null }])
  await f.run()
  let names = Object.keys(bugs)
  let tasks = await f.g.get(names.map((name) => taskEid(eids[name])))
  look?.(await f.g.read('.fixer'))
  f.close()
  return names.filter((_, i) => tasks[i]?.claim)
}
let at = (minute: number) =>
  new Date(Date.parse('2026-10-02T00:00:00.000Z') + minute * 60_000)
    .toISOString()
let met: unknown[] = []
let hurt = await queued(1, {
  bench: { spot: 'file:///home/me/bench/monitor.ts:189', first: at(0) },
  worker: { spot: 'file:///bundle/entry.js:1', first: at(1) },
  customer: {
    spot: 'file:///bundle/entry.js:2',
    first: at(2),
    account: 'person',
  },
}, (fixers) => met = fixers.map((b) => comp(b, 'fixer')?.met))
let longest = await queued(1, {
  newer: { spot: 'chunk.js:1', first: at(5) },
  older: { spot: 'chunk.js:2', first: at(1) },
})
let alike = await queued(3, {
  one: { fault: 'same fault', first: at(0) },
  two: { fault: 'same fault', first: at(1) },
  later: { fault: 'same fault', first: at(60) },
})
test('a free slot goes to the bug that hurts a customer, then to the one open longest', () => {
  equal(hurt, ['customer'])
  equal(met, [true])
  equal(longest, ['older'])
})
test('bugs that began together with one fault take one slot between them', () => {
  equal(alike, ['one', 'later'])
})
let nativeStopped = await nativeCase(true)
let { f: stoppedFixture } = nativeStopped
await put(stoppedFixture.g, [{
  entity: { eid: nativeStopped.holder },
  fixer: { bug: identityEid('bug', ['another-bug']) },
}])
await stoppedFixture.replay()
let stoppedCount = await count(stoppedFixture.g, 'fixer')
let [stoppedTask] = await stoppedFixture.g.get([taskEid(bug)])
test('a stopped native transcript releases the fixer cap without an exit', () => {
  equal(stoppedCount, 2)
  ok(stoppedTask.claim)
  stoppedFixture.close()
})
let nativeCooling = await nativeCase(true, true)
await put(nativeCooling.f.g, [{
  entity: { eid: taskEid(bug) },
  task: {},
  completed: { at: '2026-10-01T00:00:00.000Z' },
}])
await put(nativeCooling.f.tracker, [{
  entity: { eid: bug },
  regressed: { at: '2026-10-02T00:00:00.000Z' },
}])
test('a stopped native fixer cools down while its regressed work reopens', async () => {
  let { f } = nativeCooling
  await f.replay()
  equal(await count(f.g, 'fixer'), 1)
  ok(!(await f.g.get([taskEid(bug)]))[0].completed)
  f.close()
})
for (let ended of [false, true]) {
  let { f, holder } = await nativeCase(ended, true)
  await put(f.g, [{
    entity: { eid: taskEid(bug) },
    task: {},
    claim: { session: holder },
  }])
  test(`a ${ended ? 'stopped' : 'running'} native holder ${ended ? 'does not mark' : 'marks'} its bug taken`, async () => {
    await f.replay()
    equal(!!(await f.tracker.get([bug]))[0].taken, !ended)
    f.close()
  })
}

let settledCase = async () => {
  let result = await nativeCase(false, true)
  let { f, holder } = result
  await put(f.g, [
    { entity: { eid: holder }, fixer: { hits: 7 } },
    {
      entity: { eid: crypto.randomUUID() },
      entry: { session: holder },
      output: {},
      content: { body: 'The turn is done, but the bug is not resolved.' },
    },
    {
      entity: { eid: taskEid(bug) },
      task: {},
      doc: { title: 'Fix tracker bug' },
    },
  ])
  return result
}
// A report the tracker took after the fixer started: its count and its time.
let report = (
  f: Awaited<ReturnType<typeof fixture>>,
  hits = 8,
  last = new Date(Date.now() + 1000).toISOString(),
) => put(f.tracker, [{ entity: { eid: bug }, bug: { hits, last } }])

let prerequisite = async (g: Graph, assignee: 'person' | 'project') => {
  let task = crypto.randomUUID()
  let who = crypto.randomUUID()
  await put(g, [
    { entity: { eid: who }, [assignee]: {} },
    { entity: { eid: task }, task: {}, filed: { assignee: who } },
    link(taskEid(bug), 'requires', task),
  ])
  return task
}

let parked = await settledCase()
test('a settled fixer stays quiet across service restarts, wakes for a new report, and hears the next ones after its cooldown', async () => {
  let { f, holder } = parked
  let title = 'An existing task title is not an instruction for this entry'
  await put(f.g, [{ entity: { eid: taskEid(bug) }, doc: { title } }])
  let before = await count(f.g, 'entry')
  await f.run()
  await f.run()
  equal(await count(f.g, 'entry'), before)
  await report(f)
  await f.run()
  equal(await count(f.g, 'entry'), before + 1)
  let continuation = (await rows(f.g, 'entry')).find((row) =>
    String(comp(row, 'content')?.body).includes('received new reports')
  )
  ok(
    continuation && !String(comp(continuation, 'content').body).includes(title),
  )
  equal(comp((await f.g.get([taskEid(bug)]))[0], 'doc').title, title)
  await put(f.g, [{
    entity: { eid: crypto.randomUUID() },
    entry: { session: holder },
    output: {},
  }])
  await f.run()
  equal(await count(f.g, 'entry'), before + 2)
  await report(f, 9)
  await f.run()
  equal(await count(f.g, 'entry'), before + 2)
  f.close()
})

let counted = await settledCase()
test('a report from before the fixer started wakes nobody when its count arrives late', async () => {
  let { f } = counted
  let before = await count(f.g, 'entry')
  await report(f, 8, '2026-10-02T00:00:01.000Z')
  await f.run()
  equal(await count(f.g, 'entry'), before)
  await report(f, 9)
  await f.run()
  equal(await count(f.g, 'entry'), before + 1)
  f.close()
})

let shipping = await settledCase()
test('a live deploy wakes a waiting fixer once even with an unchanged tracker', async () => {
  let { f, holder } = shipping
  let before = await count(f.g, 'entry')
  await put(f.g, [{
    entity: { eid: 'a'.repeat(40) },
    deployed: { began: '2026-10-02T00:00:00.000Z' },
  }])
  await f.run()
  equal(await count(f.g, 'entry'), before)
  await put(f.g, [{
    entity: { eid: 'a'.repeat(40) },
    deployed: { live: '2026-10-02T00:00:10.000Z' },
    commit: { message: 'Repair slot selection\nMore details' },
  }])
  await f.run()
  equal(await count(f.g, 'entry'), before + 1)
  let wake = (await rows(f.g, 'entry')).find((row) =>
    String(comp(row, 'content')?.body).includes('deployment went live')
  )!
  equal(comp(wake, 'entry').session, holder)
  ok(String(comp(wake, 'content').body).includes('a'.repeat(40)))
  ok(String(comp(wake, 'content').body).includes('Repair slot selection'))
  await put(f.g, [{
    entity: { eid: crypto.randomUUID() },
    entry: { session: holder },
    output: {},
  }])
  await f.run()
  equal(await count(f.g, 'entry'), before + 2)
  f.close()
})

let waiting = await settledCase()
let personTask = await prerequisite(waiting.f.g, 'person')
let cancelledTask = await prerequisite(waiting.f.g, 'person')
await prerequisite(waiting.f.g, 'project')
await put(waiting.f.g, [
  {
    entity: { eid: cancelledTask },
    cancelled: { at: '2026-10-02T00:00:01.000Z' },
  },
  {
    entity: { eid: 'b'.repeat(40) },
    deployed: { live: '2026-10-02T00:00:10.000Z' },
  },
])
test('a deploy wake waits for the person’s prerequisite to close', async () => {
  let { f, holder } = waiting
  let before = await count(f.g, 'entry')
  await f.run()
  await f.run()
  equal(await count(f.g, 'entry'), before)
  equal((await f.tracker.read('.bug.status=open'))[0]?.entity.eid, bug)
  await put(f.g, [{
    entity: { eid: personTask },
    completed: { at: '2026-10-02T00:00:11.000Z' },
  }])
  await f.run()
  equal(await count(f.g, 'entry'), before + 1)
  equal(comp((await rows(f.g, 'entry')).at(-1)!, 'entry').session, holder)
  await put(f.g, [{
    entity: { eid: crypto.randomUUID() },
    entry: { session: holder },
    output: {},
  }])
  await f.run()
  equal(await count(f.g, 'entry'), before + 2)
  f.close()
})

let stuck = await settledCase()
await put(stuck.f.g, [
  { entity: { eid: taskEid(bug) }, blocked: { on: 'a new 5xx group' } },
  {
    entity: { eid: 'c'.repeat(40) },
    deployed: { live: '2026-10-02T00:00:10.000Z' },
  },
])
test('a blocked task’s fixer sleeps through deploys and wakes for a report', async () => {
  let { f } = stuck
  let before = await count(f.g, 'entry')
  await f.run()
  equal(await count(f.g, 'entry'), before)
  await report(f)
  await f.run()
  equal(await count(f.g, 'entry'), before + 1)
  f.close()
})

// A settled fixer whose task is blocked, a wake an hour off, and a new report.
let blockedOn = async (
  { fault = 'outside:["voip.ms","getCDR",""]', on = 'voip.ms', wake = {} }: {
    fault?: string
    on?: string
    wake?: Comp
  },
) => {
  let { f, holder } = await settledCase()
  let at = new Date(Date.now() + 3_600_000).toISOString()
  await put(f.tracker, [{ entity: { eid: bug }, bug: { fault } }])
  await put(f.g, [
    { entity: { eid: taskEid(bug) }, blocked: { on } },
    { entity: { eid: look }, wake: { at, ...wake } },
  ])
  let before = await count(f.g, 'entry')
  await report(f)
  await f.run()
  let woke = async () => await count(f.g, 'entry') - before
  return { f, holder, woke }
}
let look = crypto.randomUUID()
let down = await blockedOn({ wake: { target: taskEid(bug) } })
test('a fixer waiting on an outage sleeps through its reports until the wake', async () => {
  let { f, woke } = down
  equal(await woke(), 0)
  equal(comp((await f.tracker.get([bug]))[0], 'bug').hits, 8)
  f.config.now = () => Date.now() + 2 * 3_600_000
  await f.run()
  equal(await woke(), 1)
  let last = (await rows(f.g, 'entry')).at(-1)!
  ok(String(comp(last, 'content').body).includes('Hits: 7 → 8'))
  f.close()
})
let wakeNamed = await blockedOn({ on: `voip.ms, until ${short(look)}` })
let noWake = await blockedOn({})
let ownFault = await blockedOn({
  fault: 'missing row',
  wake: { target: taskEid(bug) },
})
test('a fixer sleeps only for the outage its task’s wake looks at', async () => {
  equal(await wakeNamed.woke(), 0)
  equal(await noWake.woke(), 1)
  equal(await ownFault.woke(), 1)
  for (let { f } of [wakeNamed, noWake, ownFault]) f.close()
})

let reportedWhileWaiting = await settledCase()
await prerequisite(reportedWhileWaiting.f.g, 'person')
await put(reportedWhileWaiting.f.g, [{
  entity: { eid: 'b'.repeat(40) },
  deployed: { live: '2026-10-02T00:00:10.000Z' },
}])
test('a new tracker report still wakes a fixer waiting on a person', async () => {
  let { f, holder } = reportedWhileWaiting
  let before = await count(f.g, 'entry')
  await report(f)
  await f.run()
  equal(await count(f.g, 'entry'), before + 1)
  let last = (await rows(f.g, 'entry')).at(-1)!
  equal(comp(last, 'entry').session, holder)
  let body = String(comp(last, 'content').body)
  ok(body.includes('new reports'))
  ok(!body.includes('A new yaks.app deployment went live.'))
  f.close()
})

let unstarted = await off({ cooldown: 0 })
await unstarted.run()
let unstartedTask = await prerequisite(unstarted.g, 'person')
await put(unstarted.g, [{ entity: { eid: project }, nofix: null }])
test('no new fixer starts while a person’s prerequisite is open, and one starts once it closes', async () => {
  let f = unstarted
  await f.run()
  await f.run()
  equal(await count(f.g, 'fixer'), 0)
  await put(f.g, [{
    entity: { eid: unstartedTask },
    completed: { at: '2026-10-02T00:00:11.000Z' },
  }])
  await f.run()
  equal(await count(f.g, 'fixer'), 1)
  f.close()
})

let legacy = await settledCase()
await put(legacy.f.g, [{
  entity: { eid: legacy.holder },
  fixer: { hits: null },
}])
test('existing fixers adopt current evidence silently and can wake on a later report', async () => {
  let { f } = legacy
  let before = await count(f.g, 'entry')
  await f.run()
  equal(await count(f.g, 'entry'), before)
  await report(f)
  await f.run()
  equal(await count(f.g, 'entry'), before + 1)
  f.close()
})

let nativeSettled = await settledCase()
let continuedScenario = await (async () => {
  try {
    let { f, holder } = nativeSettled
    let before = await count(f.g, 'entry')
    await report(f)
    await f.replay()
    equal(await count(f.g, 'fixer'), 1)
    equal(await count(f.g, 'entry'), before + 1)
    equal(comp((await f.g.get([taskEid(bug)]))[0], 'claim').session, holder)
    let last = (await rows(f.g, 'entry')).at(-1)!
    equal(comp(last, 'entry').session, holder)
    equal(comp(last, 'using').provider, provider)
    equal(comp(last, 'using').model, model)
    ok(
      String(comp(last, 'content').body).includes(
        'new reports',
      ),
    )
    // Its pending next turn prevents a second continuation on replay.
    await f.replay()
    equal(await count(f.g, 'entry'), before + 1)
    f.close()

    return undefined
  } catch (error) {
    return error
  }
})()
test('a settled native fixer continues the same session and reclaims its released task', () => {
  if (continuedScenario) throw continuedScenario
})
let ownProvider = await settledCase()
test('a woken fixer goes on with the provider it ran on, not the default', async () => {
  let { f, holder } = ownProvider
  let claude = identityEid('provider', ['claude'])
  let input = (await rows(f.g, 'entry')).find((row) => row.using)!
  await put(f.g, [
    { entity: { eid: claude }, provider: { name: 'claude' } },
    {
      entity: input.entity,
      using: { provider: claude, model, realtime: true },
    },
  ])
  await report(f)
  await f.run()
  let last = (await rows(f.g, 'entry')).find((row) =>
    comp(row, 'entry').session == holder &&
    String(comp(row, 'content')?.body).includes('received new reports')
  )!
  equal(comp(last, 'using').provider, claude)
  equal(comp(last, 'using').realtime, undefined)
  f.close()
})

let tierRoom = false
let tierFixer = await fixture({
  subscriptionAvailable: (using) =>
    Promise.resolve(
      tierRoom && using.grade == 'strong' && using.work == 'code',
    ),
})
await put(tierFixer.g, [{
  entity: { eid: HARNESS },
  using: { grade: 'strong', work: 'code' },
}])
test('heal waits for tier capacity and retries a lost-capacity race', async () => {
  let f = tierFixer
  try {
    await f.run()
    equal(await count(f.g, 'fixer'), 0)
    ok((await f.g.get([taskEid(bug)]))[0].task)

    tierRoom = true
    await f.run()
    let [fixer] = await rows(f.g, 'fixer')
    ok(fixer.native)
    let [input] = await rows(f.g, 'entry')
    equal(input.using, { grade: 'strong', work: 'code', effort: 'high' })

    await put(f.g, [
      { entity: input.entity, entry: { seq: 1 } },
      {
        entity: { eid: crypto.randomUUID() },
        entry: { session: fixer.entity.eid, seq: 2 },
        refusal: { code: 'subscription_capacity' },
        content: { body: 'Capacity changed before the ask.' },
      },
    ])
    await f.run()
    equal(await count(f.g, 'fixer'), 1)
    let retry = (await rows(f.g, 'entry')).find((row) =>
      comp(row, 'entry').session == fixer.entity.eid &&
      row.entity.eid != input.entity.eid && row.using
    )
    equal(retry?.using, input.using)
  } finally {
    f.close()
  }
})
let overPace = await fixture({
  now: () => Date.parse('2026-12-17T12:00:00.000Z'),
  subscriptionAvailable: (using) => Promise.resolve(using.realtime === true),
})
await put(overPace.g, [{
  entity: { eid: HARNESS },
  using: { grade: 'strong', work: 'code' },
}])
test('no fixer starts over weekly pace, even for a bug a person waited on', async () => {
  let f = overPace
  try {
    await put(f.tracker, [{
      entity: { eid: bug },
      bug: { hits: 9, waited: 1, days: { '2026-12-16': 4, '2026-12-17': 5 } },
    }])
    await f.run()
    equal(await count(f.g, 'fixer'), 0)
  } finally {
    f.close()
  }
})
let resolvedSettled = await settledCase()
await put(resolvedSettled.f.tracker, [{
  entity: { eid: bug },
  resolved: { at: '2026-10-02T00:00:10.000Z' },
}])
test('a resolved tracker bug never continues its settled native fixer', async () => {
  let { f } = resolvedSettled
  let before = await count(f.g, 'entry')
  await f.replay()
  equal(await count(f.g, 'entry'), before)
  ok((await f.g.get([taskEid(bug)]))[0].completed)
  f.close()
})
for (
  let gate of [
    'cancelled',
    'claimed',
    'cap',
    'managed',
    'nofix',
  ]
) {
  let { f, holder } = await settledCase()
  await report(f)
  if (gate == 'managed') {
    await put(f.g, [{ entity: { eid: holder }, native: null }])
  }
  if (gate == 'nofix') await put(f.g, [{ entity: { eid: project }, nofix: {} }])
  if (gate == 'cancelled') {
    await put(f.g, [{ entity: { eid: taskEid(bug) }, [gate]: {} }])
  }
  if (gate == 'claimed') {
    await put(f.g, [
      { entity: { eid: 'other-session' }, session: {} },
      { entity: { eid: taskEid(bug) }, claim: { session: 'other-session' } },
    ])
  }
  if (gate == 'cap') {
    await put(f.g, [{
      entity: { eid: 'other-session' },
      session: {},
      fixer: { bug: identityEid('bug', ['other-bug']) },
      process: { pid: 1 },
    }])
  }
  test(`a settled native fixer does not continue past ${gate}`, async () => {
    let before = await count(f.g, 'entry')
    await f.replay()
    equal(await count(f.g, 'entry'), before)
    equal(await count(f.g, 'fixer'), gate == 'cap' ? 2 : 1)
    f.close()
  })
}

for (let changed of ['claim', 'completed', 'cancelled']) {
  let { f, holder } = await settledCase()
  let [task] = await f.g.get([taskEid(bug)])
  let { fix } = fixing(f.g, f.config)([bug])
  if (changed == 'claim') {
    await put(f.g, [{ entity: { eid: 'racing-worker' }, session: {} }])
  }
  test(`a native continuation loses a ${changed} race without appending input`, async () => {
    let before = await count(f.g, 'entry')
    await throws(() =>
      fix(async () => {
        await put(f.g, [{
          entity: task.entity,
          [changed]: changed == 'claim' ? { session: 'racing-worker' } : {},
        }])
        return { task, bug, hits: 8, last: 'Resolve the bug explained.' }
      }), changed == 'claim' ? 'claim.session' : `${changed}.at`)
    equal(await count(f.g, 'entry'), before)
    equal(await count(f.g, 'fixer'), 1)
    let [after] = await f.g.get([taskEid(bug)])
    if (changed == 'claim') equal(comp(after, 'claim').session, 'racing-worker')
    else ok(after[changed])
    ok(!(await f.g.get([holder]))[0].exit)
    f.close()
  })
}

// Completion belongs to the tracker: a local completion cannot strand an open
// bug, even when no newer regression was recorded.
let completedNative = await settledCase()
await report(completedNative.f)
await put(completedNative.f.g, [{
  entity: { eid: taskEid(bug) },
  completed: {},
  claim: { session: completedNative.holder },
}])
let completedScenario = await (async () => {
  try {
    let { f, holder } = completedNative
    let before = await count(f.g, 'entry')
    await f.replay()
    equal(await count(f.g, 'entry'), before + 1)
    equal(await count(f.g, 'fixer'), 1)
    let [task] = await f.g.get([taskEid(bug)])
    ok(!task.completed)
    equal(comp(task, 'claim').session, holder)
    await f.replay()
    equal(await count(f.g, 'entry'), before + 1)
    f.close()

    return undefined
  } catch (error) {
    return error
  }
})()
test('completed-open native work continues atomically without a regression', () => {
  if (completedScenario) throw completedScenario
})
// A completed task and a deploy, live before or after the completion.
let completedDeploy = async (live: string) => {
  let made = await settledCase()
  await put(made.f.g, [
    {
      entity: { eid: taskEid(bug) },
      completed: { at: '2026-10-02T00:00:20.000Z' },
      claim: { session: made.holder },
    },
    { entity: { eid: 'c'.repeat(40) }, deployed: { live } },
  ])
  return { ...made, before: await count(made.f.g, 'entry') }
}
let shippedFirst = await completedDeploy('2026-10-02T00:00:10.000Z')
test('a deploy live before its task was completed wakes no fixer, then or after a report', async () => {
  let { f, holder, before } = shippedFirst
  await f.run()
  equal(await count(f.g, 'entry'), before)
  ok((await f.g.get([taskEid(bug)]))[0].completed)
  await report(f)
  await f.run()
  equal(await count(f.g, 'entry'), before + 1)
  await put(f.g, [{
    entity: { eid: crypto.randomUUID() },
    entry: { session: holder },
    output: {},
  }])
  await f.run()
  equal(await count(f.g, 'entry'), before + 2)
  f.close()
})
let shippedAfter = await completedDeploy('2026-10-02T00:00:30.000Z')
test('a deploy live after its task was completed wakes the fixer of its open bug', async () => {
  let { f, before } = shippedAfter
  await f.run()
  equal(await count(f.g, 'entry'), before + 1)
  ok(!(await f.g.get([taskEid(bug)]))[0].completed)
  f.close()
})
for (let mark of ['resolved', 'archived']) {
  let { f, before } = await completedDeploy('2026-10-02T00:00:30.000Z')
  let [stale] = await f.tracker.get([bug])
  await put(f.tracker, [{
    entity: { eid: bug },
    [mark]: { at: '2026-10-02T00:00:21.000Z' },
  }])
  test(`a bug ${mark} after the pass read it open wakes no fixer`, async () => {
    await service(f.host, {
      ...f.config,
      open: (at) => ({
        ...f.config.open!(at),
        value: [stale],
        ready: true,
      }),
    })
    equal(f.errors, [])
    equal(await count(f.g, 'entry'), before)
    ok((await f.g.get([taskEid(bug)]))[0].completed)
    f.close()
  })
}
for (let completed of [false, true]) {
  let { f, holder } = await settledCase()
  await put(f.g, [
    {
      entity: { eid: holder },
      native: null,
      session: { ended: true },
      exit: { code: 0 },
      created: { at: '2026-01-01T00:00:00.000Z' },
    },
    {
      entity: { eid: taskEid(bug) },
      claim: { session: holder },
      ...(completed ? { completed: {} } : {}),
    },
  ])
  await report(f)
  await f.replay()
  let first = await count(f.g, 'fixer')
  let [task] = await f.g.get([taskEid(bug)])
  await f.replay()
  let replayed = await count(f.g, 'fixer')
  test(`exited managed history retries ${completed ? 'completed' : 'open'} work once for a new report after cooldown`, () => {
    equal(first, 2)
    ok(!task.completed)
    ok(comp(task, 'claim').session != holder)
    equal(replayed, 2)
    f.close()
  })
}

for (let stale of [false, true]) {
  let { f, holder } = await settledCase()
  await report(f)
  await put(f.g, [
    {
      entity: { eid: 'foreign' },
      session: {},
      process: { pid: 1 },
      ...(stale ? { exit: { code: 0 } } : {}),
    },
    {
      entity: { eid: taskEid(bug) },
      claim: { session: 'foreign' },
      completed: {},
    },
  ])
  test(`${stale ? 'stale' : 'live'} foreign claims ${stale ? 'release' : 'hold'} completed-open native work`, async () => {
    let before = await count(f.g, 'entry')
    await f.replay()
    equal(await count(f.g, 'entry'), before + (stale ? 1 : 0))
    let [task] = await f.g.get([taskEid(bug)])
    equal(comp(task, 'claim').session, stale ? holder : 'foreign')
    equal(!!task.completed, !stale)
    f.close()
  })
}

let managedCooling = await settledCase()
await put(managedCooling.f.g, [
  { entity: { eid: managedCooling.holder }, native: null, exit: { code: 0 } },
  {
    entity: { eid: taskEid(bug) },
    completed: {},
    claim: { session: managedCooling.holder },
  },
])
test('exited managed continuation retains cooldown and local completion while held', async () => {
  let { f } = managedCooling
  await report(f)
  let before = await count(f.g, 'entry')
  await f.replay()
  equal(await count(f.g, 'entry'), before)
  equal(await count(f.g, 'fixer'), 1)
  ok((await f.g.get([taskEid(bug)]))[0].completed)
  f.close()
})

// A managed transcript can already be settled while its process is still
// running. That foreign worker's claim is not a stale native-turn claim.
for (let managed of [false, true]) {
  for (let stale of [false, true]) {
    let { f, holder } = await settledCase()
    await report(f)
    await put(f.g, [
      ...(managed
        ? [{
          entity: { eid: holder },
          native: null,
          exit: { code: 0 },
          created: { at: '2026-01-01T00:00:00.000Z' },
        }]
        : []),
      {
        entity: { eid: 'foreign-managed' },
        session: {},
        process: { pid: 1 },
        ...(stale ? { exit: { code: 0 } } : {}),
      },
      {
        entity: { eid: 'foreign-output' },
        entry: { session: 'foreign-managed' },
        output: {},
      },
      { entity: { eid: taskEid(bug) }, claim: { session: 'foreign-managed' } },
    ])
    test(`${managed ? 'managed retry' : 'native continuation'} ${stale ? 'reclaims exited' : 'preserves live'} foreign managed claims`, async () => {
      let before = await count(f.g, 'entry')
      await f.replay()
      equal(await count(f.g, 'entry'), before + (stale ? 1 : 0))
      equal(await count(f.g, 'fixer'), managed && stale ? 2 : 1)
      let [task] = await f.g.get([taskEid(bug)])
      equal(comp(task, 'claim').session == 'foreign-managed', !stale)
      f.close()
    })
  }
}

// A holder that has answered is still not at rest while something is to resume
// it (@yaks/session `atRest`), so the bug's fixer leaves it the claim.
let waitingOn: [string, (holder: string) => Bundle[]][] = [
  ['parked on a dependency', () => [
    { entity: { eid: 'first' }, task: {} },
    link(taskEid(bug), 'requires', 'first'),
  ]],
  ['waiting for a wake', (holder) => [{
    entity: { eid: 'later' },
    wake: { at: '2030-01-01T00:00:00Z', target: holder },
  }]],
]
for (let [why, rows] of waitingOn) {
  let { f } = await settledCase()
  await report(f)
  await put(f.g, [
    { entity: { eid: 'foreign' }, session: {}, native: {} },
    { entity: { eid: 'answer' }, entry: { session: 'foreign' }, output: {} },
    { entity: { eid: taskEid(bug) }, claim: { session: 'foreign' } },
    ...rows('foreign'),
  ])
  test(`a fixer leaves the claim of a holder ${why}`, async () => {
    await f.replay()
    let [task] = await f.g.get([taskEid(bug)])
    equal(comp(task, 'claim').session, 'foreign')
    f.close()
  })
}

// The bug's last fixer failed, and a session started for its task goes on
// after losing the claim.
let lapsed = await settledCase()
await report(lapsed.f)
await put(lapsed.f.g, [
  {
    entity: { eid: lapsed.holder },
    created: { at: '2026-01-01T00:00:00.000Z' },
  },
  {
    entity: { eid: 'broke' },
    entry: { session: lapsed.holder },
    exception: {},
  },
  { entity: { eid: taskEid(bug) }, claim: null },
  {
    entity: { eid: 'going' },
    session: { task: taskEid(bug) },
    native: {},
  },
  {
    entity: { eid: 'going-on' },
    entry: { session: 'going' },
    content: { body: 'go on' },
    using: {},
  },
])
test('no fixer starts beside a session at work on the task without its claim', async () => {
  let { f } = lapsed
  await f.replay()
  equal(await count(f.g, 'fixer'), 1)
  await put(f.g, [{
    entity: { eid: 'halt' },
    entry: { session: 'going' },
    stop: {},
  }])
  await f.replay()
  equal(await count(f.g, 'fixer'), 2)
  f.close()
})

// The fixer handed its bug to a lander, which closed the task, and so let its
// claim go, before it was done.
let landing = await settledCase()
await report(landing.f)
await put(landing.f.g, [
  { entity: { eid: taskEid(bug) }, claim: null },
  {
    entity: { eid: 'lander' },
    session: { task: taskEid(bug) },
    native: {},
    lands: { from: landing.holder },
  },
  {
    entity: { eid: 'lander-asked' },
    entry: { session: 'lander' },
    content: { body: 'land this' },
    using: {},
  },
])
test('a settled fixer is not woken beside its lander still at work without the claim', async () => {
  let { f, holder } = landing
  let before = await count(f.g, 'entry')
  await f.replay()
  equal(await count(f.g, 'entry'), before)
  ok(!(await f.g.get([taskEid(bug)]))[0].claim)
  await put(f.g, [{
    entity: { eid: 'lander-halt' },
    entry: { session: 'lander' },
    stop: {},
  }])
  await f.replay()
  let [task] = await f.g.get([taskEid(bug)])
  equal(comp(task, 'claim').session, holder)
  f.close()
})

let neverRan = await settledCase()
await report(neverRan.f)
await put(neverRan.f.g, [
  {
    entity: { eid: neverRan.holder },
    native: null,
    created: { at: '2026-01-01T00:00:00.000Z' },
  },
  { entity: { eid: taskEid(bug) }, claim: { session: neverRan.holder } },
])
test('a managed fixer that never started is replaced on its claimed task', async () => {
  let { f, holder } = neverRan
  await f.replay()
  equal(await count(f.g, 'fixer'), 2)
  ok(comp((await f.g.get([taskEid(bug)]))[0], 'claim').session != holder)
  f.close()
})

for (let closed of ['resolved', 'archived']) {
  let { f, holder } = await settledCase()
  await report(f)
  await f.replay()
  await put(f.g, [{
    entity: { eid: 'another-settled-turn' },
    entry: { session: holder },
    output: {},
  }])
  await put(f.tracker, [{ entity: { eid: bug }, [closed]: {} }])
  test(`tracker ${closed} stops subsequent continuation`, async () => {
    let before = await count(f.g, 'entry')
    await f.replay()
    await f.replay()
    equal(await count(f.g, 'entry'), before)
    equal(await count(f.g, 'fixer'), 1)
    ok(
      (await f.g.get([taskEid(bug)]))[0][
        closed == 'resolved' ? 'completed' : 'cancelled'
      ],
    )
    f.close()
  })
}

// The session runner ends a fixer once its task is done (@yaks/session).
let closedWith = await settledCase()
closedWith.f.g.use(sessions())
await report(closedWith.f)
await put(closedWith.f.g, [
  {
    entity: { eid: closedWith.holder },
    session: { ended: true, task: taskEid(bug) },
  },
  { entity: { eid: taskEid(bug) }, completed: {}, claim: null },
])
test('a fixer ended with its completed task goes on when its open bug is reported again', async () => {
  let { f, holder } = closedWith
  let before = await count(f.g, 'entry')
  await f.replay()
  equal(await count(f.g, 'fixer'), 1)
  equal(await count(f.g, 'entry'), before + 1)
  let [task] = await f.g.get([taskEid(bug)])
  let [fixer] = await f.g.get([holder])
  ok(!task.completed)
  equal(comp(task, 'claim').session, holder)
  ok(!comp(fixer, 'session').ended)
  f.close()
})

// A fixer that was stopped let its claim go, then hears explicit input.
let again = await fixture()
again.g.use(sessions())
await again.replay()
let [begun] = await rows(again.g, 'fixer')
await put(again.g, [
  {
    entity: { eid: crypto.randomUUID() },
    entry: { session: begun.entity.eid },
    stop: {},
  },
  { entity: { eid: taskEid(bug) }, claim: null },
])
test('a resumed fixer takes its task back', async () => {
  await put(again.g, [{
    entity: { eid: crypto.randomUUID() },
    entry: { session: begun.entity.eid },
    content: { body: 'go on' },
    using: {},
  }])
  let [task] = await again.g.get([taskEid(bug)])
  equal(comp(task, 'claim')?.session, begun.entity.eid)
  again.close()
})

// A terminal transcript is never resumed. A deploy does not give a new
// fixer new evidence, but a tracker report can.
for (let terminal of ['ended', 'stop', 'failed']) {
  for (let recent of [false, true]) {
    let { f, holder } = await settledCase()
    await put(f.g, [{
      entity: { eid: holder },
      created: {
        at: recent ? new Date().toISOString() : '2026-01-01T00:00:00.000Z',
      },
      ...(terminal == 'ended' ? { session: { ended: true } } : {}),
      ...(terminal == 'stop' ? { stop: {} } : {}),
    }, {
      entity: { eid: taskEid(bug) },
      completed: {},
      claim: { session: holder },
    }])
    if (terminal == 'failed') {
      await put(f.g, [{
        entity: { eid: 'failed-turn' },
        entry: { session: holder },
        exception: {},
      }])
    }
    test(`${terminal} native fixer ${recent ? 'cools down' : 'gets a replacement only for a fresh report'}`, async () => {
      let before = await count(f.g, 'entry')
      let [original] = await f.g.get([holder])
      await put(f.g, [{
        entity: { eid: crypto.randomUUID() },
        deployed: { live: '2026-10-02T00:00:10.000Z' },
      }])
      await f.replay()
      equal(await count(f.g, 'entry'), before)
      equal(await count(f.g, 'fixer'), 1)
      await report(f)
      await f.replay()
      await f.replay()
      let [task] = await f.g.get([taskEid(bug)])
      let [old] = await f.g.get([holder])
      equal(await count(f.g, 'entry'), before + (recent ? 0 : 1))
      equal(await count(f.g, 'fixer'), recent ? 1 : 2)
      equal(comp(task, 'claim').session == holder, recent)
      equal(!!task.completed, recent)
      equal(old, original)
      f.close()
    })
  }
}

for (
  let [source, scope] of [[url], ['yaks.app'], ['yaks.app', 's']] as const
) {
  let f = await fixture({ cli: 'yak --config /srv/tracker.json' })
  let [evidence] = await f.tracker.get([bug])
  let reconcile = alone(f.g, f.config)
  let kind = source == url ? 'local' : scope ? "a space's" : 'platform'
  test(`${kind} fixer instructions target their authoritative tracker`, async () => {
    await reconcile(evidence, source, (rows) => put(f.tracker, rows), scope)
    let [entry] = await rows(f.g, 'entry')
    let body = String(comp(entry, 'content').body)
    let command = `env -u YAKS_HOST yak --config /srv/tracker.json bug`
    let suffix = source == 'yaks.app'
      ? ` --source yaks.app${scope ? ` --scope ${scope}` : ''}`
      : ' --source box'
    ok(body.includes(`${command} resolve ${bug}${suffix} --broke`))
    ok(body.includes(`${command} show ${bug}${suffix}`))
    equal(body.includes('--source yaks.app'), source == 'yaks.app')
    ok(body.includes(source))
    f.close()
  })
}

test('a fixer for an Operator timing bug gets the direct trace read', async () => {
  let f = await fixture({ cli: 'yak --config /srv/tracker.json' })
  let [evidence] = await f.tracker.get([bug])
  evidence.bug = {
    ...comp(evidence, 'bug'),
    fault: 'operator turn|tool app_preview',
  }
  await alone(f.g, f.config)(evidence, PLATFORM, (rows) => put(f.tracker, rows))
  let [entry] = await rows(f.g, 'entry')
  let body = String(comp(entry, 'content').body)
  ok(body.includes('the tracker_turn tool'))
  // The space the timings name is a person's, where the session's own
  // account holds no seat: the fixer reads it as the platform admin.
  ok(body.includes('`yak <tool> --app <space>/<app> --as admin`'))
  f.close()
})

// A manually claimed native task need not wear fixer history. Its completed
// local task is not proof that the authoritative tracker was resolved.
let untagged = await settledCase()
await put(untagged.f.g, [
  { entity: { eid: untagged.holder }, fixer: null },
  {
    entity: { eid: taskEid(bug) },
    completed: {},
    claim: { session: untagged.holder },
  },
])
await untagged.f.replay()
let untaggedFixers = await rows(untagged.f.g, 'fixer')
let [untaggedTask] = await untagged.f.g.get([taskEid(bug)])
await untagged.f.replay()
let untaggedReplayed = await count(untagged.f.g, 'fixer')
test('completed task held by an untagged settled native session gets one tracker fixer', () => {
  equal(untaggedFixers.length, 1)
  ok(untaggedFixers[0].entity.eid != untagged.holder)
  equal(comp(untaggedTask, 'claim').session, untaggedFixers[0].entity.eid)
  ok(!untaggedTask.completed)
  equal(untaggedReplayed, 1)
  untagged.f.close()
})

let alreadyTaken = await fixture({ cap: 1 })
await alreadyTaken.run()
let takenTask = (await rows(alreadyTaken.g, 'task'))[0]
let takenHolder = String(comp(takenTask, 'claim').session)
let getTaken = alreadyTaken.g.get
alreadyTaken.g.get = (ids, comps, options) => {
  if (ids.includes(takenHolder) && comps === undefined) {
    throw new Error('an already reported opening does not need fixer status')
  }
  return getTaken(ids, comps, options)
}
test('a replay of a taken opening does not read the holder transcript', async () => {
  await alreadyTaken.replay()
  equal(!!(await alreadyTaken.tracker.get([bug]))[0].taken, true)
  alreadyTaken.close()
})

let guardGuardCooled = await fixture({ cap: 1, cooldown: 1e12 })
let guardGuardCooledHolder = crypto.randomUUID()
await put(guardGuardCooled.g, [{
  entity: { eid: guardGuardCooledHolder },
  fixer: { bug },
  created: { at: new Date().toISOString() },
}])
let readGuardCooled = guardGuardCooled.g.read
guardGuardCooled.g.read = (query, options) => {
  if (
    typeof query == 'object' &&
    JSON.stringify(query).includes('"path":["fixer"]') &&
    JSON.stringify(query).includes('"path":["exit"]')
  ) {
    throw new Error('cooldown does not need a global fixer capacity read')
  }
  return readGuardCooled(query, options)
}
test('cooldown refuses a new fixer before reading global capacity', async () => {
  await guardGuardCooled.run()
  guardGuardCooled.g.read = readGuardCooled
  equal((await rows(guardGuardCooled.g, 'fixer')).length, 1)
  equal(guardGuardCooled.errors, [])
  guardGuardCooled.close()
})

// A managed fixer's slot never needs the status of its transcript. Keep that
// projection unavailable while ordinary reads and writes remain real.
let managedStatus = await fixture({ cap: 1 })
let otherFault = crypto.randomUUID()
await put(managedStatus.g, [{
  entity: { eid: otherFault },
  doc: { title: 'Other fault' },
}, {
  entity: { eid: 'managed-status-holder' },
  fixer: { bug: otherFault },
  session: {},
  process: { pid: 42 },
}])
let managedStatusRead = managedStatus.g.read.bind(managedStatus.g)
managedStatus.g.read = (query, options) => {
  let q = JSON.stringify(query)
  if (q.includes('status') && q.includes('session')) {
    throw new Error('managed fixer inspected transcript status')
  }
  return managedStatusRead(query, options)
}
test('a managed fixer fills capacity without deriving any transcript status', async () => {
  await managedStatus.replay()
  equal(await count(managedStatus.g, 'fixer'), 1)
  equal(await count(managedStatus.g, 'task'), 1)
  managedStatus.close()
})

// Bugs standing in each state a whole pass meets: open work held by a running
// fixer or waiting at the cap, and closed work completed or cancelled. Then
// one more whole pass, with every box read it makes counted.
let standing = async (open: number, closed: number) => {
  let f = await fixture()
  let bugs = (kind: string, n: number) =>
    Array.from({ length: n }, (_, i) => identityEid('bug', [`${kind} ${i}`]))
  let report = (eids: string[]) =>
    put(
      f.tracker,
      eids.map((eid) => ({
        entity: { eid },
        bug: { fault: eid, hits: 1, last: '2026-10-02T00:00:01.000Z' },
        doc: { title: eid },
      })),
    )
  let shut = bugs('closed', closed)
  await report(bugs('open', open - 1))
  await f.run()
  await report(shut)
  await f.run()
  await put(
    f.tracker,
    shut.map((eid, i) => ({
      entity: { eid },
      [i % 2 ? 'archived' : 'resolved']: {},
    })),
  )
  await f.run()
  let { read, get, address } = f.g
  let reads = 0
  f.g.read = (...args) => (reads++, read(...args))
  f.g.get = (...args) => (reads++, get(...args))
  f.g.address = (...args) => (reads++, address(...args))
  f.commits.length = f.trackerCommits.length = 0
  await f.run()
  Object.assign(f.g, { read, get, address })
  let found = {
    reads,
    writes: [...f.commits, ...f.trackerCommits],
    tasks: await count(f.g, 'task'),
    fixers: await count(f.g, 'fixer'),
    taken: (await f.tracker.read(and(present('taken')))).length,
    closed: await count(f.g, 'completed') + await count(f.g, 'cancelled'),
  }
  f.close()
  return found
}
let few = await standing(3, 2)
let many = await standing(9, 8)
test('a whole pass reads every bug it follows at once', () => {
  let { reads } = few
  equal(few, { reads, writes: [], tasks: 5, fixers: 2, taken: 2, closed: 2 })
  equal(many, { reads, writes: [], tasks: 17, fixers: 2, taken: 2, closed: 8 })
})

// The Sessions switch uses this same graph mark; pending work survives off/on.
let switched = await (async () => {
  let f = await fixture({ cooldown: 0 })
  await put(f.g, [{ entity: { eid: project }, nofix: {} }])
  await f.run()
  let paused = {
    tasks: await count(f.g, 'task'),
    fixers: await count(f.g, 'fixer'),
    entries: await count(f.g, 'entry'),
  }
  await put(f.g, [{ entity: { eid: project }, nofix: null }])
  await f.replay()
  let resumed = {
    tasks: await count(f.g, 'task'),
    fixers: await count(f.g, 'fixer'),
    entries: await count(f.g, 'entry'),
  }
  f.close()
  return { paused, resumed }
})()
test('unmuting the home project resumes pending bugs without duplicating work', () => {
  equal(switched.paused, { tasks: 1, fixers: 0, entries: 0 })
  equal(switched.resumed, { tasks: 1, fixers: 1, entries: 1 })
})

// Each reopening has its own knock, even when starts are muted. A restarted
// follower finds the work already open.
let mutedRegression = await regression()
await put(mutedRegression.g, [
  { entity: { eid: project }, nofix: {} },
  {
    entity: (await rows(mutedRegression.g, 'fixer'))[0].entity,
    created: { at: '2026-10-02T00:00:01.000Z' },
  },
])
test('successive regressions each knock once while fixer starts are muted', async () => {
  let { g, tracker } = mutedRegression
  await mutedRegression.replay()
  equal(await count(g, 'fixer'), 1)
  ok(!(await g.get([taskEid(bug)]))[0].completed)
  let knocks = await rows(g, 'knock')
  equal(knocks.length, 2)
  ok(
    knocks.some((row) =>
      String(comp(row, 'doc').body).startsWith('Regressed bug:')
    ),
  )
  await mutedRegression.replay()
  equal(await count(g, 'knock'), 2)
  await put(tracker, [{
    entity: { eid: bug },
    resolved: { at: '2026-10-02T00:00:03.500Z' },
  }])
  await mutedRegression.replay()
  equal(await count(g, 'knock'), 2)
  await put(tracker, [{
    entity: { eid: bug },
    resolved: null,
    regressed: { at: '2026-10-02T00:00:04.000Z' },
    bug: { hits: 9, last: '2026-10-02T00:00:04.000Z' },
  }])
  await mutedRegression.replay()
  equal(await count(g, 'knock'), 3)
  await mutedRegression.replay()
  equal(await count(g, 'knock'), 3)
  await put(g, [{ entity: { eid: project }, nofix: null }])
  await mutedRegression.replay()
  equal(await count(g, 'fixer'), 2)
  equal(await count(g, 'knock'), 3)
  mutedRegression.close()
})

// The Worker stamps the same opening with its own clock, and its follower
// answers the bug too: neither is another opening.
let restamped = await regression()
await restamped.replay()
test('one reopening knocks once, however many stamps it is told with', async () => {
  let { g, tracker, config } = restamped
  equal(await count(g, 'knock'), 2)
  let [row] = await tracker.get([bug])
  let moved = {
    ...row,
    regressed: { ...comp(row, 'regressed'), at: '2026-10-02T00:00:20.000Z' },
  }
  await alone(g, config)(moved, url, (rows) => put(tracker, rows))
  await alone(g, config)(moved, PLATFORM, (rows) => put(tracker, rows))
  equal(await count(g, 'knock'), 2)
  restamped.close()
})

// A regression knock refers to the bug without repeating the new reporter text.
let told = await regression()
await put(told.tracker, [{
  entity: { eid: bug },
  regressed: {
    at: '2026-10-02T00:00:03.000Z',
    error: 'occurrence',
    message: 'Error: gate failed (4941ab6c4) https://ci.test/runs/2',
    commit: '4941ab6c4'.padEnd(40, '0'),
  },
}])
await told.replay()
let toldBodies = (await rows(told.g, 'knock'))
  .map((row) => String(comp(row, 'doc').body))
  .filter((body) => body.startsWith('Regressed bug:'))
told.close()
test('a reopening knock points to the tracker without quoting the report', () => {
  equal(toldBodies.length, 1)
  ok(toldBodies[0].includes(`${url}/${bug}`))
  ok(toldBodies[0].includes(`bug show ${bug}`))
  ok(!toldBodies[0].includes('gate failed'))
  ok(!toldBodies[0].includes('missing row'))
})

let pausedNativeRegression = await settledCase()
await put(pausedNativeRegression.f.g, [
  {
    entity: { eid: pausedNativeRegression.holder },
    created: { at: '2026-01-01T00:00:00.000Z' },
  },
  { entity: { eid: project }, nofix: {} },
  {
    entity: { eid: taskEid(bug) },
    completed: { at: '2026-10-01T00:00:00.000Z' },
  },
])
await put(pausedNativeRegression.f.tracker, [{
  entity: { eid: bug },
  regressed: { at: '2026-10-02T00:00:00.000Z' },
}])
await pausedNativeRegression.f.replay()
await put(pausedNativeRegression.f.g, [{
  entity: { eid: project },
  nofix: null,
}])
test('unmuting reopened regression starts a fresh fixer instead of continuing its previous opening', async () => {
  let { f, holder } = pausedNativeRegression
  await f.replay()
  equal(await count(f.g, 'fixer'), 2)
  let [task] = await f.g.get([taskEid(bug)])
  ok(comp(task, 'claim').session != holder)
  f.close()
})

// A bug whose opening names the session whose work raised it and that work's
// task, done: the session is still at work (`up`), over with the provider and
// model it ran on recorded (`resumable`), or over with none (`ended`). The
// bug is resolved and comes back once, and the finished task stays as it was.
let ran = { provider, model, effort: 'max' }
let raised = async (
  state: 'up' | 'resumable' | 'ended' | 'quiet' | 'stopped',
  kind = 'ci',
  fromFixer = false,
) => {
  let f = await fixture(fromFixer ? { cap: 1 } : {})
  f.g.use(sessions())
  let session = crypto.randomUUID(), work = crypto.randomUUID()
  let running = crypto.randomUUID()
  let done = { at: '2026-10-02T00:00:00.000Z' }
  let up = state == 'up' || state == 'stopped', quiet = state == 'quiet'
  await put(f.g, [
    {
      entity: { eid: session },
      session: up || quiet ? {} : { ended: true },
      ...up ? { process: { pid: 1 } } : quiet ? {} : { exit: { code: 0 } },
      ...state == 'stopped' ? { stop: {} } : {},
      ...fromFixer ? { fixer: { bug: work } } : {},
    },
    ...fromFixer
      ? [{
        entity: { eid: running },
        session: {},
        process: { pid: 42 },
        fixer: { bug: other },
      }]
      : [],
    ...state == 'resumable'
      ? [{
        entity: { eid: crypto.randomUUID() },
        entry: { session },
        content: { body: 'land the lens mover' },
        using: { ...ran, realtime: true },
      }, { entity: { eid: crypto.randomUUID() }, entry: { session }, stop: {} }]
      : [],
    {
      entity: { eid: work },
      task: {},
      doc: { title: 'land the lens mover' },
      completed: done,
    },
  ])
  await put(f.tracker, [{
    entity: { eid: bug },
    during: { session, entity: work, kind },
    doc: { title: 'gate failed on main: lens moves https://ci.test/runs/2' },
  }])
  f.commits.length = 0
  await f.replay()
  let [opened] = await f.g.get([taskEid(bug)])
  let knocks = await rows(f.g, 'knock')
  let fixers = await rows(f.g, 'fixer')
  let inputs = async () => {
    let them = await f.g.read(and(present('entry'), present('using')))
    let mine = them.filter((e) => comp(e, 'entry').session == session)
    return (await f.g.get(mine.map((e) => e.entity.eid)))
      .filter((e) => comp(e, 'content').body != 'land the lens mover')
  }
  let told = await inputs()
  if (fromFixer) {
    await put(f.g, [{ entity: { eid: running }, exit: { code: 0 } }])
  }
  await f.replay()
  let replayed = await inputs()
  let [reconciled] = await f.g.get([taskEid(bug)])
  await put(f.tracker, [{
    entity: { eid: bug },
    resolved: { at: '2026-10-02T00:00:02.000Z' },
  }])
  await f.replay()
  await put(f.tracker, [{
    entity: { eid: bug },
    resolved: null,
    regressed: { at: '2026-10-02T00:00:03.000Z' },
  }])
  await f.replay()
  let [task] = await f.g.get([work])
  let [own] = await f.g.get([taskEid(bug)])
  let again = await inputs()
  let later = await rows(f.g, 'fixer')
  f.close()
  return {
    session,
    done,
    task,
    opened,
    own,
    knocks,
    fixers,
    told,
    replayed,
    reconciled,
    again,
    later,
    about: (await f.g.get([edgeEid(work, 'about', bug)]))[0],
  }
}
let atWork = await raised('up'), ended = await raised('ended')
let resumable = await raised('resumable')
let witness = await raised('resumable', 'call')
let priorFixer = await raised('resumable', 'ci', true)
test('a bug goes to the session at work that raised it, on its own task', () => {
  let { session, done, task, opened, knocks, fixers, about } = atWork
  equal(comp(task, 'completed').at, done.at)
  ok(!about && opened.task && !opened.completed)
  equal(comp(opened, 'claim').session, session)
  equal(fixers, [])
  equal(knocks.map((k) => comp(k, 'knock').target), [session])
  let body = String(comp(knocks[0], 'doc').body)
  ok(!body.includes('TypeError: missing row') && body.includes('bug resolve'))
  ok(body.includes('Fix it forward first'))
  ok(body.includes('lens moves https://ci.test/runs/2'))
})
test('a bug whose session ended starts it again where it ran, once per opening', () => {
  let { session, opened, own, knocks, fixers, told, replayed, again, later } =
    resumable
  equal(comp(opened, 'claim').session, session)
  equal([fixers, later], [[], []])
  equal(knocks, [])
  equal(told.map((e) => comp(e, 'using')), [ran])
  let body = String(comp(told[0], 'content').body)
  ok(body.includes('Fix it forward first') && body.includes('bug resolve'))
  ok(!body.includes('TypeError: missing row'))
  ok(body.includes('lens moves https://ci.test/runs/2'))
  ok(
    again.every((e) =>
      !String(comp(e, 'content').body).includes('missing row')
    ),
  )
  equal(replayed.length, 1)
  equal(again.length, 2)
  equal(comp(own, 'claim').session, session)
})
test('a bug a session only saw does not start it again once it ended', () => {
  let { opened, knocks, fixers, told } = witness
  equal([told, fixers.length], [[], 1])
  equal(comp(opened, 'claim').session, fixers[0].entity.eid)
  equal(knocks.map((k) => comp(k, 'knock').target), [project])
})
let maker = await raised('resumable', 'made')
test('a report on what an ended session made asks it whether it was its test', () => {
  let { session, opened, fixers, told, replayed } = maker
  equal(comp(opened, 'claim').session, session)
  equal([fixers, told.length, replayed.length], [[], 1, 1])
  let body = String(comp(told[0], 'content').body)
  ok(body.includes('your own test or a fault') && body.includes('bug archive'))
  ok(!body.includes('TypeError: missing row'))
})
let filedFirst = await fixture()
let [letterTask, author] = [crypto.randomUUID(), crypto.randomUUID()]
await put(filedFirst.g, [
  { entity: { eid: author }, session: {}, process: { pid: 1 } },
  { entity: { eid: letterTask }, task: {}, doc: { title: 'Letter' } },
  link(letterTask, 'about', bug),
])
await put(filedFirst.tracker, [{
  entity: { eid: bug },
  during: { session: author, kind: 'made' },
}])
await filedFirst.replay()
test('a report whose letter filed its task first still asks its maker, once', async () => {
  let { g, replay, close } = filedFirst
  let held = async () => comp((await g.get([letterTask]))[0], 'claim')?.session
  try {
    equal([await held(), await count(g, 'fixer')], [author, 0])
    await put(g, [{ entity: { eid: letterTask }, claim: null }])
    await replay()
    equal(await count(g, 'fixer'), 1)
    equal(await count(g, 'knock'), 1)
  } finally {
    close()
  }
})
let letGo = await fixture()
let tester = crypto.randomUUID()
await put(letGo.g, [{
  entity: { eid: tester },
  session: {},
  process: { pid: 1 },
}])
await put(letGo.tracker, [{
  entity: { eid: bug },
  during: { session: tester, kind: 'made' },
}])
await letGo.replay()
test('a fixer starts once the session that made it lets the task go', async () => {
  let { g, replay, close } = letGo
  try {
    equal(await count(g, 'fixer'), 0)
    await put(g, [{ entity: { eid: taskEid(bug) }, claim: null }])
    await replay()
    equal(await count(g, 'fixer'), 1)
  } finally {
    close()
  }
})
// A hooked session with no process and no turn going on shows no work.
let quiet = await raised('quiet', 'call')
test('a bug a quiet session only saw goes to a fixer, not to it', () => {
  let { opened, knocks, fixers } = quiet
  equal(fixers.length, 1)
  equal(comp(opened, 'claim').session, fixers[0].entity.eid)
  equal(knocks.map((k) => comp(k, 'knock').target), [project])
})
test('CI work from an ended fixer waits for another fixer slot', () => {
  let { session, opened, reconciled, told, replayed } = priorFixer
  equal(opened.claim, undefined)
  equal([told, replayed], [[], []])
  ok(comp(reconciled, 'claim').session != session)
})
let stopping = await raised('stopped')
test('CI recovery falls back to a fixer when the lander is stopped with a process still up', () => {
  let { opened, knocks, fixers } = stopping
  equal(knocks.map((k) => comp(k, 'knock').target), [project])
  equal(fixers.length, 1)
  equal(comp(opened, 'claim').session, fixers[0].entity.eid)
})
test('a bug whose session ended with no provider on record starts a fixer on its own task', () => {
  let { done, task, opened, knocks, fixers, about } = ended
  equal(comp(task, 'completed').at, done.at)
  ok(!about && opened.task && !opened.completed)
  equal(fixers.length, 1)
  equal(comp(opened, 'claim').session, fixers[0].entity.eid)
  equal(knocks.map((k) => comp(k, 'knock').target), [project])
})
test('the task a bug was raised on stays finished as the bug resolves and comes back', () => {
  for (let { done, task, own } of [atWork, ended]) {
    equal(comp(task, 'completed').at, done.at)
    ok(!own.completed)
  }
})

// An Operator's platform_bug report is tagged `waiting`: its person waits on
// it, so its fixer starts past the cap, though never over pace.
let waitingFixer = await fixture({
  cap: 0,
  subscriptionAvailable: () => Promise.resolve(true),
})
await put(waitingFixer.g, [{
  entity: { eid: HARNESS },
  using: { grade: 'strong', work: 'code' },
}])
await put(waitingFixer.tracker, [{
  entity: { eid: crypto.randomUUID() },
  error: {
    bug,
    at: '2026-10-02T00:00:01.000Z',
    message: 'app_transfer refused',
    tags: { request: 'operator found a platform fault', waiting: 'operator' },
  },
}])
test('a bug a person waits on starts its fixer past the cap', async () => {
  let f = waitingFixer
  try {
    await f.run()
    let [fixer] = await rows(f.g, 'fixer')
    ok(fixer?.native)
    let [input] = await rows(f.g, 'entry')
    equal(input.using, { grade: 'strong', work: 'code', effort: 'high' })
  } finally {
    f.close()
  }
})

// A tracker names a bug's culprit or its spot (@yaks/tracker `placed`); either
// says where to look, and neither that the cause is known.
let marks = async (place: Comp) => {
  let at = await fixture()
  await put(at.tracker, [{ entity: { eid: bug }, bug: place }])
  await at.replay()
  let [task] = await at.g.get([taskEid(bug)])
  at.close()
  return !!task.low_risk
}
let spotted = await marks({ spot: 'packages/a/mod.ts:3' })
let named = await marks({ culprit: identityEid('symbol', ['a']) })
test('a new bug is not marked low_risk for naming its culprit or its spot', () => {
  equal([spotted, named], [false, false])
})

let handoff = await settledCase()
let landed = 'f'.repeat(40)
let lander = crypto.randomUUID()
await put(handoff.f.g, [{
  entity: { eid: handoff.holder },
  session: { ended: true },
  created: { at: '2026-10-02T00:00:04.000Z' },
}, {
  entity: { eid: lander },
  lands: { from: handoff.holder },
}, {
  entity: { eid: landed },
  commit: { target: taskEid(bug), message: 'Fix one cause' },
  $actor: { via: lander },
}, {
  entity: { eid: 'e'.repeat(40) },
  commit: { target: taskEid(bug), message: 'Landed by someone else' },
  $actor: { via: crypto.randomUUID() },
}])
test('a replacement inherits the previous findings and the tracker records its landed commit', async () => {
  let { f, holder } = handoff
  try {
    await report(f, 8, '2026-10-02T00:00:03.000Z')
    await f.replay()
    equal(await count(f.g, 'fixer'), 1)
    equal(await count(f.g, 'comment'), 1)
    let [attempt] = await f.tracker.read('.fix_attempt')
    equal(attempt.fix_attempt, {
      bug,
      session: holder,
      outcome: 'unresolved',
      commits: landed,
    })
    await report(f, 9)
    await f.replay()
    await f.replay()
    equal(await count(f.g, 'fixer'), 2)
    let [comment] = await rows(f.g, 'comment')
    equal(comp(comment, 'comment').target, taskEid(bug))
    ok(
      String(comp(comment, 'doc').body).includes(
        'The turn is done, but the bug is not resolved.',
      ),
    )
    let request = (await rows(f.g, 'entry')).find((entry) =>
      comp(entry, 'entry').session != holder && entry.using
    )!
    ok(
      String(comp(request, 'content').body).includes(
        String(comp(comment, 'doc').body),
      ),
    )
    equal(await count(f.g, 'comment'), 1)
  } finally {
    f.close()
  }
})

let incidentFirst = '2026-10-02T00:00:00.000Z'
let incidentLast = '2026-10-02T00:02:00.000Z'
let activity = (hits: number) =>
  Object.fromEntries(
    Array.from(
      { length: 5 },
      (_, i) => [Date.parse(incidentLast) / 60_000 - i, hits],
    ),
  )
let storageFault = 'a versioned write outside a unit of the store'
let incident = async (available: boolean) => {
  let f = await fixture({
    cap: 1,
    now: () => Date.parse(incidentLast),
    subscriptionAvailable: () => Promise.resolve(available),
  })
  let busy = crypto.randomUUID()
  let operator = crypto.randomUUID()
  let persona = crypto.randomUUID()
  await put(f.g, [
    { entity: { eid: HARNESS }, using: { grade: 'strong', work: 'code' } },
    { entity: { eid: operator }, session: { persona, operator: true } },
    { entity: { eid: persona }, persona: { home: project } },
    {
      entity: { eid: busy },
      native: {},
      session: {},
      fixer: { bug: identityEid('bug', [busy]) },
    },
    {
      entity: { eid: crypto.randomUUID() },
      entry: { session: busy },
      using: { provider, model },
      content: { body: 'Already working on another bug' },
    },
  ])
  let record = (hits: number, fault = storageFault) =>
    put(f.tracker, [{
      entity: { eid: bug },
      bug: {
        fault,
        hits,
        first: incidentFirst,
        last: incidentLast,
        minutes: activity(hits < 5 ? 1 : hits < 20 ? 6 : hits < 70 ? 12 : 19),
        spot: 'packages/example/mod.ts:7',
      },
    }])
  let task = async () => (await f.g.get([taskEid(bug)]))[0]
  let alerts = () => f.g.read(and(present('knock'), every()))
  return { ...f, operator, record, task, alerts }
}
let incidentStart = await incident(true)
test('an escalating store bug gets the incident slot while the ordinary cap is full', async () => {
  let f = incidentStart
  try {
    await f.record(3, 'ordinary bug')
    await f.run()
    let initial = await f.task()
    equal(comp(initial, 'filed').priority, 1)
    ok(!initial.claim)
    await put(f.g, [{ entity: { eid: taskEid(bug) }, low_risk: {} }])
    await f.record(13)
    await f.run()
    let raised = await f.task()
    equal(comp(raised, 'filed').priority, 0.5)
    ok(!raised.low_risk && !raised.claim)
    await f.record(51)
    await f.run()
    let urgent = await f.task()
    equal(comp(urgent, 'filed').priority, 0)
    ok(urgent.claim)
    let session = comp(urgent, 'claim').session
    let [fixer] = await f.g.get([String(session)], ['fixer', 'native'])
    equal(comp(fixer, 'fixer').bug, bug)
    ok(fixer.native)
    await f.record(100)
    await f.run()
    equal((await f.alerts()).map((row) => comp(row, 'knock').target), [project])
  } finally {
    f.close()
  }
})
let incidentAlert = await incident(false)
test('an unattended store incident knocks the operator once when subscriptions have no room', async () => {
  let f = incidentAlert
  try {
    await f.record(51)
    await f.run()
    let task = await f.task()
    ok(!task.low_risk && !task.claim)
    equal(comp(task, 'filed').priority, 0)
    // Each call starts another service with no in-memory acknowledgement.
    await f.record(101)
    await f.run()
    let alerts = await f.alerts()
    equal(alerts.map((row) => comp(row, 'knock')), [
      { target: f.operator, about: task.entity.eid },
    ])
    equal(await count(f.g, 'fixer'), 1)
  } finally {
    f.close()
  }
})

let failedBuilds = await incident(false)
test('a failed build knocks the operator at its first report when no fixer can start', async () => {
  let f = failedBuilds
  try {
    await f.record(1, 'build failed:yak:build command: ERR_PNPM_TARBALL')
    await f.run()
    await f.run()
    let task = await f.task()
    equal(comp(task, 'filed').priority, 0)
    let alerts = await f.alerts()
    equal(alerts.map((row) => comp(row, 'knock')), [
      { target: f.operator, about: task.entity.eid },
    ])
    ok(String(comp(alerts[0], 'doc').body).includes('production build of yak'))
  } finally {
    f.close()
  }
})

let incidentQueue = await incident(true)
test('the fastest incident gets the one extra slot and the other knocks the operator', async () => {
  let f = incidentQueue
  let faster = identityEid('bug', ['faster incident'])
  try {
    await f.record(51)
    await put(f.tracker, [{
      entity: { eid: faster },
      bug: {
        fault: 'another store write failed',
        hits: 101,
        minutes: activity(19),
        first: incidentFirst,
        last: incidentLast,
      },
    }])
    await f.run()
    let [fastest] = await f.g.get([taskEid(faster)])
    ok(fastest.claim && !fastest.low_risk)
    let unattended = await f.task()
    ok(!unattended.claim)
    equal(await count(f.g, 'fixer'), 2)
    equal(
      (await f.alerts()).map((row) => comp(row, 'knock').target).sort(),
      [f.operator, project].sort(),
    )
  } finally {
    f.close()
  }
})

let paired = async (available: boolean) => {
  let f = await incident(available)
  let appTracker = trackerGraph()
  let scope = crypto.randomUUID()
  let app = crypto.randomUUID()
  let copy = crypto.randomUUID()
  let seen = watches(appTracker)
  let record = (minutes: Record<string, number>) =>
    Promise.all([
      put(f.tracker, [{
        entity: { eid: bug },
        bug: { fault: storageFault, hits: 20, last: incidentLast, minutes },
      }]),
      put(appTracker, [{
        entity: { eid: copy },
        bug: {
          app,
          mirror: bug,
          fault: storageFault,
          hits: 20,
          last: incidentLast,
          minutes,
        },
      }]),
    ])
  let run = () =>
    service(f.host, {
      ...f.config,
      remote: { url: 'https://tracker.example' },
      trackers: [],
      spaces: () => Promise.resolve([scope]),
      open: (url, scope) =>
        scope ? door(appTracker, seen) : f.config.open!(url),
    })
  return { ...f, run, record, appTracker, copy }
}

let burst = await paired(true)
test('one burst in both trackers files one ordinary task without spending the incident slot', async () => {
  let f = burst
  try {
    await f.record({ [Date.parse(incidentLast) / 60_000]: 20 })
    await f.run()
    let task = await f.task()
    equal(comp(task, 'filed').priority, 1)
    equal(await count(f.g, 'task'), 1)
    equal(await count(f.g, 'fixer'), 1)
    equal(await count(f.g, 'about'), 2)
    equal((await f.alerts()).map((row) => comp(row, 'knock').target), [project])
  } finally {
    f.close()
  }
})

let sharedAlert = await paired(false)
test('a sustained incident in both trackers alerts once across service restarts', async () => {
  let f = sharedAlert
  try {
    await f.record(activity(12))
    await f.run()
    await f.run()
    equal(await count(f.g, 'task'), 1)
    equal((await f.alerts()).map((row) => comp(row, 'knock').target), [
      f.operator,
    ])
  } finally {
    f.close()
  }
})

let sharedWork = await paired(true)
test('mirrored bugs share a fixer, and either open tracker keeps the task open', async () => {
  let f = sharedWork
  try {
    await f.record(activity(12))
    await f.run()
    let task = await f.task()
    ok(task.claim)
    equal(await count(f.g, 'fixer'), 2) // including the already busy fixer
    let [own] = await f.appTracker.get([f.copy])
    let [mirror] = await f.tracker.get([bug])
    equal(comp(own, 'taken')?.task, ok(comp(mirror, 'taken')?.task))
    await put(f.tracker, [{ entity: { eid: bug }, archived: {} }])
    await f.run()
    ok(!(await f.task()).cancelled)
    await put(f.appTracker, [{ entity: { eid: f.copy }, resolved: {} }])
    await f.run()
    ok((await f.task()).completed)
    equal(await count(f.g, 'task'), 1)
  } finally {
    f.close()
  }
})
