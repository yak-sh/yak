import { clock, test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { type Bundle, type Comp, type Graph, graph, mint } from '@yaks/graph'
import { effectDoc, effects } from '@yaks/effects'
import { accountEid, limitRows } from '@yaks/model'
import { identityEid } from '@yaks/graph/identity'
import { edgeKeywords, link } from '@yaks/edge'
import { processes } from '@yaks/process'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { onDisk } from '@yaks/file/local'
import { planWaits, sessionDerived, sessions, unwait } from '@yaks/session'
import { storage } from '@yaks/sqlite'
import { stepping } from '../sqlite/testing.ts'
import { claude, codex } from './adapters.ts'
import {
  asked,
  detached,
  down,
  finish,
  follow,
  type Opts,
  resume,
  start,
} from './run.ts'
import { FILTERED, LIMIT, UNREACHABLE } from './standin.ts'
import {
  asking,
  FAKE,
  host,
  launching,
  playing,
  STANDIN,
  standing,
  tracked,
  until,
} from './testing.ts'

// A log file and the run that wrote it, both already over: `follow` then does
// one pass and returns, which is the whole importer without a process.
let logged = async (
  lines: unknown[],
  code: number | null = 0,
  g = tracked().g,
) => {
  let dir = Deno.makeTempDirSync({ prefix: 'spawn-' })
  await g.apply(asking('S1', 'E1', 'do it'))
  await g.apply([{
    entity: { eid: 'S1' },
    process: { pid: 1, command: 'fake' },
    exit: { code },
  }])
  Deno.writeTextFileSync(
    `${dir}/S1.out`,
    lines.map((l) => typeof l == 'string' ? l : JSON.stringify(l)).join('\n') +
      '\n',
  )
  return { g, dir, close: () => Deno.removeSync(dir, { recursive: true }) }
}

let entries = async (g: Pick<Graph, 'read'>) =>
  await g.read('.entry&.order=entry.seq&*')

let comp = (b: Bundle | undefined, name: string) => b?.[name] as Comp

test('a request is the using on the transcript, read back as a job', async () => {
  let { g } = tracked()
  await g.apply(asking('S1', 'E1', 'fix it', { effort: 'high' }))
  assertEquals(await asked(g, 'S1'), {
    provider: 'fake',
    speaks: 'fake',
    session: 'S1',
    model: 'fake-1',
    effort: 'high',
    instruction: 'fix it',
    ask: { to: FAKE.model, through: 'E1' },
  })
  // A transcript nobody asked a provider for is nobody's to start.
  await g.apply([{ entity: { eid: 'S2' }, session: {} }])
  assertEquals(await asked(g, 'S2'), null)
})

let alone = tracked().g
await alone.apply(asking('S1', 'E1', 'fix it', { model: undefined }))
await alone.apply([{
  entity: { eid: FAKE.provider },
  using: { model: FAKE.model },
}])

test('a request naming the provider alone runs and asks its default model', async () => {
  let job = await asked(alone, 'S1')
  assertEquals([job?.model, job?.ask], ['fake-1', {
    to: FAKE.model,
    through: 'E1',
  }])
})

for (let resumed of [false, true]) {
  test(`a ${resumed ? 'continued' : 'first'} provider-only launch keeps its recorded alias`, async () => {
    let { g } = tracked()
    let opus = identityEid('model', ['opus'])
    let sonnet = identityEid('model', ['sonnet'])
    await g.apply([
      ...asking('S1', 'E1', 'fix it', { model: undefined }),
      { entity: { eid: FAKE.provider }, using: { model: opus } },
      { entity: { eid: opus }, model: { name: 'opus' } },
      { entity: { eid: sonnet }, model: { name: 'sonnet' } },
      { ...link(FAKE.provider, 'serves', opus), serves: { name: 'opus' } },
      { ...link(FAKE.provider, 'serves', sonnet), serves: { name: 'sonnet' } },
    ])
    if (resumed) {
      await g.apply([
        {
          entity: { eid: 'S1' },
          session: { id: 'provider-thread' },
          process: { pid: 1, command: 'fake' },
          exit: { code: 0 },
        },
        {
          entity: { eid: 'E3' },
          entry: { session: 'S1' },
          content: { body: 'continue' },
          using: { provider: FAKE.provider },
        },
      ])
    }
    await g.apply(asking('S2', 'E2', 'choose another', { model: FAKE.model }))
    assertEquals((await asked(g, 'S2'))?.model, 'fake-1')
    let dir = Deno.makeTempDirSync({ prefix: 'spawn-' })
    let launched = launching()
    try {
      await start(g, 'S1', {
        dir,
        cwd: dir,
        adapters: { fake: claude },
        launch: launched.launch,
        signal: AbortSignal.abort(),
      })
      let argv = launched.started[0]
      assertEquals(argv[argv.indexOf('--model') + 1], 'opus')
      let [request] = await g.get([resumed ? 'E3' : 'E1'])
      assertEquals(comp(request, 'using').model, opus)
      await g.apply([{
        entity: { eid: FAKE.provider },
        using: { model: sonnet },
      }])
      assertEquals((await asked(g, 'S1'))?.model, 'opus')
      assertEquals((await asked(g, 'S1'))?.ask.to, opus)
    } finally {
      Deno.removeSync(dir, { recursive: true })
    }
  })
}

test('a continued launch carries the current task and feedback from its previous runs', async () => {
  let { g } = tracked()
  let owner = mint(), previous = mint()
  await g.apply([
    ...asking('S1', 'E1', 'previous brief'),
    {
      entity: { eid: 'S1' },
      session: { id: 'provider-thread' },
      process: { pid: 1, command: 'fake' },
      exit: { code: 0 },
    },
    { entity: { eid: owner }, doc: { title: 'Owner' } },
    { entity: { eid: previous }, session: {} },
    {
      entity: { eid: 'work' },
      task: {},
      claim: { session: 'S1' },
      doc: { title: 'The task', body: 'Current task body.' },
    },
    {
      entity: { eid: mint() },
      comment: { target: 'work' },
      knock: { target: previous, from: owner },
      doc: { body: 'Keep the foreground fade.' },
    },
    {
      entity: { eid: 'E2' },
      entry: { session: 'S1' },
      content: { body: 'Continue the detail pass.' },
      using: { provider: FAKE.provider },
    },
  ])
  let dir = Deno.makeTempDirSync({ prefix: 'spawn-' })
  let launched = launching()
  try {
    await start(g, 'S1', {
      dir,
      cwd: dir,
      adapters: { fake: claude },
      launch: launched.launch,
      signal: AbortSignal.abort(),
    })
    let instruction = launched.started[0].at(-1)!
    assertStringIncludes(instruction, 'Current task body.')
    assertStringIncludes(instruction, 'from Owner: Keep the foreground fade.')
    assertStringIncludes(instruction, 'Continue the detail pass.')
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
})

// Before the five-hour reset in the stand-in's `hours` recording.
const ACCOUNT_TIME = Date.parse('2026-11-24T19:00:00Z')

test('a grade-only request launches on its selected subscription, and later refuses paid capacity', async () => {
  let { g } = tracked()
  let provider = identityEid('provider', ['codex'])
  let model = identityEid('model', ['sol'])
  let home = '/fixture/.codex'
  let account = accountEid(home)
  let at = new Date(ACCOUNT_TIME - 60_000).toISOString()
  let resets = new Date(ACCOUNT_TIME + 48 * 3_600_000).toISOString()
  let meter = (used: number) =>
    limitRows([{
      provider: 'codex',
      account,
      window: 10080,
      used,
      overage: true,
      resets,
    }], at)
  let input = (session: string, eid: string): Bundle[] => [
    { entity: { eid: session }, session: {} },
    {
      entity: { eid },
      entry: { session },
      content: { body: 'Do the work.' },
      using: { grade: 'strong', work: 'code' },
    },
  ]
  await g.apply([
    {
      entity: { eid: provider },
      provider: { name: 'codex', transport: 'process' },
    },
    { entity: { eid: model }, model: { name: 'sol', grade: 'strong' } },
    { ...link(provider, 'serves', model), serves: { name: 'sol' } },
    { entity: { eid: account }, account: { home, provider, offered: true } },
    ...meter(20),
    ...input('S1', 'E1'),
  ], { trusted: true })
  let dir = Deno.makeTempDirSync({ prefix: 'spawn-' })
  let launched = launching()
  let options = {
    dir,
    cwd: dir,
    clock: clock(ACCOUNT_TIME),
    launch: launched.launch,
    env: { HOME: dir, OPENAI_API_KEY: 'comped-key' },
    signal: AbortSignal.abort(),
  }
  try {
    await start(g, 'S1', options)
    let argv = launched.started[0]
    assertEquals(argv[0], 'codex')
    assertEquals(argv[argv.indexOf('-m') + 1], 'sol')
    assert(argv.includes('forced_login_method="chatgpt"'))
    assertEquals(launched.envs[0].CODEX_HOME, home)
    assertEquals(launched.envs[0].OPENAI_API_KEY, undefined)
    let [request] = await g.get(['E1'], ['using'])
    let using = comp(request, 'using')
    assertEquals([using.grade, using.model, using.account], [
      'strong',
      model,
      account,
    ])

    let blocked = input('S2', 'E2')
    blocked[1].using = {
      ...comp(blocked[1], 'using'),
      provider,
      model,
      account,
    }
    await g.apply([...blocked, ...meter(100)], { trusted: true })
    assertEquals(await start(g, 'S2', options), null)
    assertEquals(launched.started.length, 1)
    let stopped = (await entries(g)).find((b) =>
      comp(b, 'entry').session == 'S2' && b.stop
    )
    assertStringIncludes(
      String(comp(stopped, 'content').body),
      'No subscription has verified room',
    )
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
})

// Two Claude accounts offered to runs, the personal one well over its weekly
// pace: three days into the week, 90% of it used.
let accounts = async (g: Graph) => {
  let provider = identityEid('provider', ['claude'])
  let own = accountEid('/u/.claude'), teams = accountEid('/u/.claude-teams')
  await g.apply([
    { entity: { eid: provider }, provider: { name: 'claude' } },
    ...[own, teams].map((eid, i) => ({
      entity: { eid },
      account: {
        home: ['/u/.claude', '/u/.claude-teams'][i],
        provider,
        offered: true,
      },
    })),
    {
      entity: { eid: 'L1' },
      rate_limit: {
        provider,
        account: own,
        window: 10080,
        used: 40,
        resets: new Date(ACCOUNT_TIME + 4 * 86400_000).toISOString(),
      },
    },
  ])
  return { own, teams }
}

let started = async (g: Graph, session: string, o: Opts = {}) => {
  let dir = Deno.makeTempDirSync({ prefix: 'spawn-' })
  let launched = launching()
  try {
    await start(g, session, {
      dir,
      cwd: dir,
      adapters: { fake: claude },
      env: { HOME: '/u', CLAUDE_CONFIG_DIR: '/u/.elsewhere' },
      clock: clock(ACCOUNT_TIME),
      launch: launched.launch,
      signal: AbortSignal.abort(),
      ...o,
    })
    return launched.envs[0]
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
}

test('a first run signs in with the offered account further under its weekly pace, kept on its request', async () => {
  let { g } = tracked(false)
  let { teams } = await accounts(g)
  await g.apply(asking('S1', 'E1', 'fix it'))
  assertEquals((await started(g, 'S1')).CLAUDE_CONFIG_DIR, '/u/.claude-teams')
  let [request] = await g.get(['E1'])
  assertEquals(comp(request, 'using').account, teams)
  assertEquals((await asked(g, 'S1'))?.account, {
    eid: teams,
    home: '/u/.claude-teams',
  })
})

test('a spawn leaves the account a person is talking on to them while another has room', async () => {
  let { g } = tracked(false)
  let { own, teams } = await accounts(g)
  // Three days into the week: both accounts under their pace.
  await g.apply([
    { entity: { eid: 'L1' }, rate_limit: { used: 10 } },
    {
      entity: { eid: 'L2' },
      rate_limit: {
        provider: identityEid('provider', ['claude']),
        account: teams,
        window: 10080,
        used: 40,
        resets: new Date(ACCOUNT_TIME + 4 * 86400_000).toISOString(),
      },
    },
  ])
  let operator = async (home: string, ended = false) => {
    let [file] = await onDisk(g, `${home}/projects/-w/${mint()}.jsonl`)
    let session = mint()
    await g.apply([file, {
      entity: { eid: session },
      session: { transcript: file.entity.eid, operator: true, ended },
    }], { trusted: true })
  }
  await operator('/u/.claude-teams', true)
  let account = async (n: number) => {
    await g.apply(asking(`S${n}`, `E${n}`, 'fix it'))
    await started(g, `S${n}`)
    return comp((await g.get([`E${n}`]))[0], 'using').account
  }
  assertEquals(await account(1), own)
  await operator('/u/.claude')
  assertEquals(await account(2), teams)
  // Every other account over its pace has no room for a spawn: the
  // person's, under its pace, is taken after all.
  await g.apply([{ entity: { eid: 'L2' }, rate_limit: { used: 70 } }])
  assertEquals(await account(3), own)
})

test('a run that ran before its request recorded an account carries its thread into the one it is given', async () => {
  let { g } = tracked(false)
  let dir = Deno.makeTempDirSync({ prefix: 'spawn-' })
  let [own, teams] = ['.claude', '.claude-teams'].map((n) => `${dir}/${n}`)
  let thread = (home: string) => `${home}/projects/-w/thread.jsonl`
  Deno.mkdirSync(`${own}/projects/-w`, { recursive: true })
  Deno.writeTextFileSync(thread(own), '{}\n')
  let provider = identityEid('provider', ['claude'])
  let launched = launching()
  try {
    await g.apply([
      ...asking('S1', 'E1', 'fix it'),
      { entity: { eid: provider }, provider: { name: 'claude' } },
      {
        entity: { eid: accountEid(teams) },
        account: { home: teams, provider, offered: true },
      },
      {
        entity: { eid: 'S1' },
        session: { id: 'thread' },
        process: { pid: 1, command: 'fake' },
        exit: { code: 0 },
      },
      {
        entity: { eid: 'E3' },
        entry: { session: 'S1' },
        content: { body: 'continue' },
        using: { provider: FAKE.provider },
      },
    ])
    await start(g, 'S1', {
      dir,
      cwd: dir,
      adapters: { fake: claude },
      env: { HOME: dir },
      launch: launched.launch,
      signal: AbortSignal.abort(),
    })
    assertEquals(launched.envs[0].CLAUDE_CONFIG_DIR, teams)
    let there = (path: string) => Deno.stat(path).then(() => true, () => false)
    assertEquals([await there(thread(own)), await there(thread(teams))], [
      false,
      true,
    ])
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
})

test("a run signs in with its account's own token, never one the server inherited", async () => {
  let env = { HOME: '/u', CLAUDE_CODE_OAUTH_TOKEN: 'inherited' }
  let reveal = (connection: string) => Promise.resolve(`token of ${connection}`)
  let tokened = tracked(false).g
  let { teams } = await accounts(tokened)
  let connection = mint()
  await tokened.apply([{
    entity: { eid: teams },
    account: { token: connection },
  }], { trusted: true })
  await tokened.apply(asking('S1', 'E1', 'fix it'))
  let own = await started(tokened, 'S1', { env, reveal })
  assertEquals(
    [own.CLAUDE_CONFIG_DIR, own.CLAUDE_CODE_OAUTH_TOKEN],
    ['/u/.claude-teams', `token of ${connection}`],
  )
  let bare = tracked(false).g
  await accounts(bare)
  await bare.apply(asking('S1', 'E1', 'fix it'))
  let login = await started(bare, 'S1', { env, reveal })
  assertEquals(
    [login.CLAUDE_CONFIG_DIR, login.CLAUDE_CODE_OAUTH_TOKEN],
    ['/u/.claude-teams', undefined],
  )
})

test('a first run passes over an account whose five hours are spent', async () => {
  let { g } = tracked(false)
  let { teams } = await accounts(g)
  await g.apply([{
    entity: { eid: 'L2' },
    rate_limit: {
      provider: identityEid('provider', ['claude']),
      account: teams,
      window: 300,
      used: 100,
      resets: new Date(ACCOUNT_TIME + 3600_000).toISOString(),
    },
  }])
  await g.apply(asking('S1', 'E1', 'fix it'))
  let env = await started(g, 'S1')
  assertEquals([env.HOME, env.CLAUDE_CONFIG_DIR], ['/u', undefined])
})

test('a session resumed on an account whose five hours are spent goes on in another with room, its thread moved there', async () => {
  let { g } = tracked(false)
  let dir = Deno.makeTempDirSync({ prefix: 'spawn-' })
  let [jeff, bob] = ['.claude-teams-jeff', '.claude-teams-bob']
    .map((n) => `${dir}/${n}`)
  let thread = (home: string) => `${home}/projects/-w/thread.jsonl`
  Deno.mkdirSync(`${jeff}/projects/-w`, { recursive: true })
  Deno.writeTextFileSync(thread(jeff), '{}\n')
  let provider = identityEid('provider', ['claude'])
  let five = (account: string, used: number) => ({
    entity: { eid: `L-${used}` },
    rate_limit: {
      provider,
      account,
      window: 300,
      used,
      resets: new Date(ACCOUNT_TIME + 3600_000).toISOString(),
    },
  })
  let launched = launching()
  try {
    await g.apply([
      ...asking('S1', 'E1', 'fix it'),
      { entity: { eid: provider }, provider: { name: 'claude' } },
      ...[jeff, bob].map((home) => ({
        entity: { eid: accountEid(home) },
        account: { home, provider, offered: true },
      })),
      five(accountEid(jeff), 100),
      five(accountEid(bob), 65),
      { entity: { eid: 'E1' }, using: { account: accountEid(jeff) } },
      {
        entity: { eid: 'S1' },
        session: { id: 'thread' },
        process: { pid: 1, command: 'fake' },
        exit: { code: 0 },
      },
      {
        entity: { eid: 'E2' },
        entry: { session: 'S1' },
        content: { body: 'one more thing' },
        using: { provider: FAKE.provider, account: accountEid(jeff) },
      },
    ])
    await start(g, 'S1', {
      dir,
      cwd: dir,
      adapters: { fake: claude },
      env: { HOME: dir },
      usage: dir,
      clock: clock(ACCOUNT_TIME),
      launch: launched.launch,
      signal: AbortSignal.abort(),
    })
    assertEquals(launched.envs[0].CLAUDE_CONFIG_DIR, bob)
    assertEquals(
      comp((await g.get(['E2']))[0], 'using').account,
      accountEid(bob),
    )
    let there = (path: string) => Deno.stat(path).then(() => true, () => false)
    assertEquals([await there(thread(jeff)), await there(thread(bob))], [
      false,
      true,
    ])
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
})

test('a queued run whose selected account spent its week, with no other with room, records why without launching', async () => {
  let { g } = tracked(false)
  let { own, teams } = await accounts(g)
  await g.apply([
    ...asking('S1', 'E1', 'fix it'),
    { entity: { eid: 'E1' }, using: { account: own } },
    { entity: { eid: 'L1' }, rate_limit: { used: 100 } },
    {
      entity: { eid: 'L2' },
      rate_limit: {
        provider: identityEid('provider', ['claude']),
        account: teams,
        window: 10080,
        used: 100,
        resets: new Date(ACCOUNT_TIME + 86400_000).toISOString(),
      },
    },
  ])
  assertEquals(await started(g, 'S1'), undefined)
  let [session] = await g.get(['S1'])
  assertEquals(session.process, undefined)
  let [receipt] = (await entries(g)).filter((row) => row.stop)
  assertEquals(
    comp(receipt, 'content').body,
    'No eligible account has plan capacity. .claude-teams has used 100% of ' +
      'its week, .claude has used 100% of its week, 1 assigned.',
  )
})

// The personal account reserved for its operator: withdrawn from runs.
let reserve = (eid: string) => ({
  entity: { eid },
  account: { offered: false },
})

test('a run with the personal account withdrawn and every other full starts nothing, and says why', async () => {
  let { g } = tracked(false)
  let { own, teams } = await accounts(g)
  await g.apply([
    reserve(own),
    {
      entity: { eid: 'L2' },
      rate_limit: {
        provider: identityEid('provider', ['claude']),
        account: teams,
        window: 10080,
        used: 100,
        resets: new Date(ACCOUNT_TIME + 86400_000).toISOString(),
      },
    },
    ...asking('S1', 'E1', 'fix it'),
  ])
  assertEquals(await started(g, 'S1'), undefined)
  let [receipt] = (await entries(g)).filter((row) => row.stop)
  assertEquals(
    comp(receipt, 'content').body,
    'No eligible account has plan capacity. .claude-teams has used 100% of its week.',
  )
})

test('a request naming the withdrawn personal account runs on another with room', async () => {
  let { g } = tracked(false)
  let { own, teams } = await accounts(g)
  await g.apply([
    reserve(own),
    ...asking('S1', 'E1', 'fix it'),
    { entity: { eid: 'E1' }, using: { account: own } },
  ])
  assertEquals((await started(g, 'S1')).CLAUDE_CONFIG_DIR, '/u/.claude-teams')
  assertEquals(comp((await g.get(['E1']))[0], 'using').account, teams)
})

test("a run its five hours end carries on in another account with room, its thread and the session's account moved there", async () => {
  let { g } = tracked(false)
  let dir = Deno.makeTempDirSync({ prefix: 'spawn-' })
  let provider = identityEid('provider', ['claude'])
  let [bob, jeff] = ['.claude-teams-bob', '.claude-teams-jeff']
    .map((name) => `${dir}/${name}`)
  let thread = (home: string) => `${home}/projects/-w/S1.jsonl`
  Deno.mkdirSync(`${bob}/projects/-w`, { recursive: true })
  Deno.writeTextFileSync(thread(bob), '{}\n')
  let runs: { args: string[]; env: Record<string, string> }[] = []
  let errors: unknown[] = []
  let settled = () => Promise.resolve()
  let detach = detached((release) => {
    settled = release
  })
  try {
    await g.apply([
      ...standing('S1', 'E1', 'hours'),
      { entity: { eid: provider }, provider: { name: 'claude' } },
      ...[bob, jeff].map((home) => ({
        entity: { eid: accountEid(home) },
        account: { home, provider, offered: true },
      })),
      {
        entity: { eid: 'L1' },
        rate_limit: {
          provider,
          account: accountEid(jeff),
          window: 10080,
          used: 50,
        },
      },
    ])
    await start(g, 'S1', {
      cwd: dir,
      dir,
      env: { HOME: dir },
      clock: clock(ACCOUNT_TIME),
      usage: dir,
      detach,
      report: (error) => void errors.push(error),
      launch: (store, spec, o) => {
        runs.push({ args: spec.args ?? [], env: spec.env ?? {} })
        assert(runs.length <= 2, 'both accounts have spent their five hours')
        return playing(store, spec, o)
      },
    })
    await settled()
    assertEquals(
      runs.map((r) => [r.env.CLAUDE_CONFIG_DIR, r.args.includes('--resume')]),
      [[bob, false], [jeff, true]],
    )
    assertEquals(errors, [])
    await assertRejects(() => Deno.stat(`${dir}/S1.out`), Deno.errors.NotFound)
    let there = (path: string) => Deno.stat(path).then(() => true, () => false)
    assertEquals([await there(thread(bob)), await there(thread(jeff))], [
      false,
      true,
    ])
    assertEquals((await asked(g, 'S1'))?.account?.eid, accountEid(jeff))
    // Its second run's five hours ended too, and the first account has none
    // left: it ends there.
    let ending = (await entries(g)).filter((e) => e.stop)
      .map((e) => comp(e, 'failed')?.reason)
    assertEquals(ending, ['Plan limit reached', 'Plan limit reached'])
    // No account has room: it waits on budget until the first five hours
    // reset, live meanwhile, and its starter hears when.
    let reset = '2026-11-24T19:50:00.000Z'
    let [wait] = await g.read('.plan_wait .wake *')
    assertEquals(
      [comp(wait, 'wake').target, comp(wait, 'wake').at],
      ['S1', reset],
    )
    assertEquals(comp(wait, 'plan_wait').account, accountEid(jeff))
    assertStringIncludes(String(comp(wait, 'wake').note), 'resume it')
    assertEquals([...await planWaits(g, ['S1'])], [['S1', reset]])
    assertEquals(comp((await g.get(['S1']))[0], 'session')?.ended, undefined)
    // A new run of it is the wait dealt with.
    assertEquals((await unwait(g, 'S1')).length, 1)
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
})

test('a run whose provider could not be reached is retried once, and the retry ending the same way is the failure', async () => {
  let { g } = tracked()
  let dir = Deno.makeTempDirSync({ prefix: 'spawn-' })
  let told: string[] = []
  let runs = 0
  try {
    await g.apply(standing('S1', 'E1', 'unreachable'))
    await start(g, 'S1', {
      cwd: dir,
      dir,
      poll: 5,
      launch: (store, spec, o) => (runs++, playing(store, spec, o)),
      report: heard(told),
    })
    await until(
      async () =>
        runs == 2 &&
        await Deno.stat(`${dir}/S1.out`).then(() => false, () => true),
      'the retry to end',
    )
    let ending = (await entries(g)).filter((e) => e.stop)
      .map((e) => comp(e, 'failed')?.reason)
    assertEquals([runs, ending, told], [2, [
      'Provider unreachable',
      'Provider unreachable',
    ], [
      `run ended: Error: a spawned run ended: the provider could not be reached: ${UNREACHABLE}`,
    ]])
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
})

test('a request naming its account runs on it, and the default account on no variable', async () => {
  let { g } = tracked(false)
  let { own } = await accounts(g)
  await g.apply(asking('S1', 'E1', 'fix it', { account: own }))
  let env = await started(g, 'S1')
  assertEquals([env.HOME, env.CLAUDE_CONFIG_DIR], ['/u', undefined])
})

test('a run whose provider offers no account starts nothing, never the default login, and says why', async () => {
  let { g } = tracked(false)
  await g.apply(asking('S1', 'E1', 'fix it'))
  assertEquals(await started(g, 'S1'), undefined)
  assertEquals((await g.get(['S1']))[0]?.process, undefined)
  let [receipt] = (await entries(g)).filter((row) => row.stop)
  assertEquals(
    comp(receipt, 'content').body,
    'No claude account is offered to runs, so S1 starts nothing.',
  )
})

test('a provider-only HTTP request belongs to the native runner', async () => {
  let { g } = tracked()
  await g.apply([
    ...asking('S1', 'E1', 'fix it', { model: undefined }),
    { entity: { eid: FAKE.provider }, provider: { transport: 'http' } },
  ])
  assertEquals(
    await start(g, 'S1', {
      launch: () => {
        throw new Error('unexpected CLI launch')
      },
    }),
    null,
  )
})

test('an effort the model does not serve is refused, not launched', async () => {
  let { g } = tracked()
  await g.apply(asking('S1', 'E1', 'fix it', { effort: 'extreme' }))
  await g.apply([{
    entity: { eid: FAKE.model },
    model: { efforts: 'low medium high' },
  }])
  let said = await asked(g, 'S1').catch((e: Error) => e.message)
  assert(String(said).includes('unknown effort: extreme'), String(said))
})

test('the log becomes the transcript: one entry per line that says something', async () => {
  let { g, dir, close } = await logged([
    { type: 'system', subtype: 'init', session_id: 'abc' },
    {
      type: 'assistant',
      message: {
        id: 'msg_1',
        content: [{ type: 'text', text: 'hi' }],
        usage: { output_tokens: 3 },
      },
    },
    'Client.listTools() called but server does not advertise tools capability',
    { type: 'result', usage: { output_tokens: 3 } },
  ])
  try {
    await follow(g, 'S1', claude.read, { dir })
    let said = await entries(g)
    // The request, the model request with what it used, what it said, and
    // the final import receipt — the line that was not JSON is left in the
    // file, and the result closes a turn, not the run.
    assertEquals(said.length, 4)
    assertEquals(comp(said[1], 'usage').output_tokens, 3)
    assertEquals(comp(said[2], 'content').body, 'hi')
    // Everything a provider prints is output, and the run is the session.
    assertEquals(comp(said[2], 'output').source, 'S1')
    let [file] = await onDisk(g, `${dir}/S1.out`)
    assertEquals(comp(said[2], 'lines'), { file: file.entity.eid, start: 2 })
    assertEquals(comp(said[3], 'stop'), {})
    // The line that says what the provider calls its own thread patches the
    // session rather than becoming an entry.
    let [row] = await g.read('.session&*')
    assertEquals(comp(row, 'session').id, 'abc')
    assertEquals(await Deno.stat(`${dir}/S1.out`).catch(() => null), null)

    // The stamp is the cursor: reading the same file again imports nothing.
    await follow(g, 'S1', claude.read, { dir })
    assertEquals((await entries(g)).length, 4)
  } finally {
    close()
  }
})

test('a run that stopped talking is still over, and says so once', async () => {
  let { g, dir, close } = await logged([
    { type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }] } },
  ], 3)
  try {
    await follow(g, 'S1', claude.read, { dir })
    let said = await entries(g)
    let last = said.at(-1)!
    assertEquals(comp(last, 'stop'), {})
    assertEquals(comp(last, 'failed').reason, 'Provider exited 3')
    assertEquals(comp(last, 'content').body, 'the provider exited 3')
    // And it is written once, however often the tail is run again.
    await follow(g, 'S1', claude.read, { dir })
    assertEquals((await entries(g)).length, said.length)
  } finally {
    close()
  }
})

test('a log cleaned since the last run is read whole by a reader that did not launch the next', async () => {
  let says = (text: string) =>
    JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'text', text }] },
    })
  let { g, dir, close } = await logged([says('one'), says('two')])
  let drain = () => Promise.resolve()
  let detach = detached((release) => drain = release)
  let opts = { dir, cwd: dir, poll: 5, adapters: { fake: claude }, detach }
  try {
    await follow(g, 'S1', claude.read, { dir })
    await g.apply([asking('S1', 'E2', 'more').at(-1)!])
    await start(g, 'S1', {
      ...opts,
      handed: true,
      launch: async (store, spec, o) => {
        await Deno.writeTextFile(
          `${dir}/S1.out`,
          [says('three'), says('four'), ''].join('\n'),
        )
        await store.apply([{
          entity: { eid: 'S1' },
          process: { pid: 1, command: spec.command },
          exit: { code: 0 },
        }])
        assertEquals(o?.watched, false)
        return {
          eid: 'S1',
          pid: 1,
          done: Promise.resolve(null),
          elapsed: () => 0,
        }
      },
    })
    await resume(g, opts)
    await drain()
    let rows = await entries(g)
    assertEquals(
      rows.map((e) => comp(e, 'content')?.body).filter((b) =>
        ['one', 'two', 'three', 'four'].includes(String(b))
      ),
      ['one', 'two', 'three', 'four'],
    )
    assertEquals(rows.filter((e) => e.stop).length, 2)
  } finally {
    close()
  }
})

test('a run handed to another watcher is finished by it alone', async () => {
  let { g, dir, close } = await logged([{ type: 'result' }])
  try {
    let p = crypto.randomUUID()
    await g.apply([
      { entity: { eid: p }, process: { pid: Deno.pid, roles: ['effects'] } },
      { entity: { eid: 'S1' }, process: { watcher: p } },
    ])
    await follow(g, 'S1', claude.read, { dir })
    assertEquals((await entries(g)).some((e) => e.stop), false)
  } finally {
    close()
  }
})

test('a checkout whose removal was cut off is finished, not read as one', async () => {
  let { g, dir, close } = await logged([{ type: 'result' }])
  let worktrees = Deno.makeTempDirSync({ prefix: 'spawn-trees-' })
  try {
    // Git, killed while it removed the checkout, left its .git gone.
    Deno.mkdirSync(`${worktrees}/S1/node_modules/x`, { recursive: true })
    let told: unknown[] = []
    await follow(g, 'S1', claude.read, {
      dir,
      worktrees,
      report: (e) => told.push(e),
    })
    assertEquals(told, [])
    assertEquals(await Deno.stat(`${worktrees}/S1`).catch(() => null), null)
  } finally {
    close()
    Deno.removeSync(worktrees, { recursive: true })
  }
})

// A report that keeps each failure as its step, its error and, after a
// slash, the cause it carries apart from the message its bug is keyed by.
let heard =
  (told: string[]) => (e: unknown, c?: { tags?: Record<string, string> }) =>
    void told.push(
      [`${c?.tags?.step}: ${e}`, (e as Error).cause].filter(Boolean).join(
        ' / ',
      ),
    )

// How a run that ended `code`, having printed `err` on stderr, reads at its
// end, and the failures told of it; `asked` when somebody stopped it.
let ending = async (
  code: number | null,
  err: string,
  asked = false,
  lines: unknown[] = [],
  reason?: 'disk_full' | 'exit_write_failed' | 'reboot',
) => {
  let { g, dir, close } = await logged(lines, code)
  Deno.writeTextFileSync(`${dir}/S1.err`, err)
  if (asked) await g.apply([{ entity: { eid: 'S1' }, stop: {} }])
  if (reason) await g.apply([{ entity: { eid: 'S1' }, exit: { reason } }])
  let told: string[] = []
  try {
    await follow(g, 'S1', claude.read, { dir, report: heard(told) })
    return [comp((await entries(g)).at(-1), 'content').body, told]
  } finally {
    close()
  }
}

test('runs without an exit record are told alike, whatever each last printed', async () => {
  let missing = 'the provider and its wrapper ended without an exit record'
  assertEquals(await ending(null, 'Exit code 2 ls: a.ts'), [
    `${missing}: Exit code 2 ls: a.ts`,
    [`run ended: Error: a spawned run ended: ${missing} / Exit code 2 ls: a.ts`],
  ])
})

test('a failed tool call is not the reason a run ended without an exit record', async () => {
  let missing = 'the provider and its wrapper ended without an exit record'
  let err = 'a warning on stderr'
  let toolError = 'Exit code 1: could not open the debug script'
  let { g, dir, close } = await logged([
    {
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash' }] },
    },
    {
      type: 'user',
      message: {
        content: [{
          type: 'tool_result',
          tool_use_id: 'toolu_1',
          content: toolError,
          is_error: true,
        }],
      },
    },
    {
      type: 'assistant',
      message: { content: [{ type: 'text', text: 'I will keep going.' }] },
    },
  ], null)
  let told: string[] = []
  try {
    Deno.writeTextFileSync(`${dir}/S1.err`, err)
    await follow(g, 'S1', claude.read, { dir, report: heard(told) })
    let rows = await entries(g)
    let tool = rows.find((row) => row.result)
    assertEquals(comp(tool, 'refusal')?.code, 'is_error')
    assertEquals(comp(tool, 'content')?.body, toolError)
    let end = rows.at(-1)
    assertEquals(comp(end, 'failed')?.reason, 'Provider exit was not observed')
    assertEquals(comp(end, 'content')?.body, `${missing}: ${err}`)
    assertEquals(told, [
      `run ended: Error: a spawned run ended: ${missing} / ${err}`,
    ])
  } finally {
    close()
  }
})

test('an exit record recovered after disk exhaustion names the disk failure', async () => {
  let how = 'the provider exited 101 during a disk-full incident: last line'
  assertEquals(await ending(101, 'last line', false, [], 'disk_full'), [
    how,
    [`process exit record: Error: Disk full during a spawned process exit / ${how}`],
  ])
})

test('each reboot queues one continuation on the same transcript', async () => {
  let vocab = loadVocab([...host.docs, effectDoc], [edgeKeywords])
  let fx = effects(vocab, { write: (b) => g.apply(b, { trusted: true }) })
  let g = graph({
    storage: ram(vocab, { number: true }),
    vocab,
    plugins: [sessions(), processes(), fx],
  })
  fx.handle({ spawn_start: () => {} })
  let { dir, close } = await logged([], null, g)
  let told: string[] = []
  let drain = () => Promise.resolve()
  let detach = detached((release) => drain = release)
  let opts = { dir, adapters: { fake: claude }, detach, report: heard(told) }
  let recover = async () => {
    await resume(g, opts)
    await drain()
  }
  try {
    for (let at of ['1000', '2000']) {
      let watcher = mint()
      Deno.writeTextFileSync(`${dir}/S1.started`, at)
      await g.apply([
        { entity: { eid: watcher }, process: { pid: 1 }, exit: {} },
        {
          entity: { eid: 'S1' },
          process: { watcher },
          exit: { reason: 'reboot' },
        },
      ])
      await recover()
      // A new watcher sees the same exit before the queued retry starts.
      await recover()
    }
    let rows = await entries(g)
    let asked = rows.filter((e) => e.using).map((e) => comp(e, 'content').body)
    assertEquals(
      asked.at(-1),
      'The machine restarted and ended your last turn. Carry on where you left off.',
    )
    let ends = rows.filter((e) => e.stop)
    assertEquals(asked.length, 3)
    let queued = await g.read('.effect.handler=spawn_start')
    assertEquals(queued.length, 3)
    assertEquals(ends.map((e) => comp(e, 'interrupted')?.code), [
      'restart',
      'restart',
    ])
    assertEquals(ends.some((e) => e.failed != null), false)
    assertEquals(told, [])
  } finally {
    close()
  }
})

test('a run somebody stopped says how it ended, and is not told', async () => {
  assertEquals(await ending(143, '', true), [
    'asked to stop, the provider was ended by SIGTERM (exit 143)',
    [],
  ])
})

for (
  let [code, signal] of [[129, 'SIGHUP'], [130, 'SIGINT'], [143, 'SIGTERM']]
) {
  test(`a provider stopped by ${signal} outside the graph is not a bug`, async () => {
    assertEquals(await ending(Number(code), ''), [
      `asked to stop, the provider was ended by ${signal} (exit ${code})`,
      [],
    ])
  })
}

// How a run of the stand-in provider ends, through the door a live run
// takes: the request names the provider row, whose command the launch plays.
// Its last entry's failure and text, the failures told of it, and the
// providers whose plans it left a reading of.
let standin = async (ending: string, recorded = false) => {
  let { g } = tracked()
  let dir = Deno.makeTempDirSync({ prefix: 'spawn-' })
  let told: string[] = []
  try {
    await g.apply(standing('S1', 'E1', ending, recorded))
    await start(g, 'S1', {
      cwd: dir,
      dir,
      poll: 5,
      launch: playing,
      report: heard(told),
    })
    // A finished run's log is cleaned last, after its ending is written.
    await until(
      () => Deno.stat(`${dir}/S1.out`).then(() => false, () => true),
      'the run to finish',
    )
    let last = (await entries(g)).at(-1)
    let read = (await g.read('.rate_limit *') as Bundle[])
      .map((r) => comp(r, 'rate_limit').provider)
    return [
      comp(last, 'failed')?.reason,
      comp(last, 'content')?.body,
      told,
      read,
    ]
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
}

test('a provider row names its command, and the CLI it speaks names its adapter', async () => {
  let { g } = tracked()
  await g.apply(standing('S1', 'E1', 'clean'))
  let job = await asked(g, 'S1')
  assertEquals([job?.provider, job?.speaks, job?.command, job?.model], [
    'standin',
    'claude',
    STANDIN.command,
    'clean',
  ])
})

test('when no Claude account has room, Codex continues the same session from its checkpoint', async () => {
  let { g } = tracked(false)
  let dir = Deno.makeTempDirSync({ prefix: 'spawn-' })
  let claudeProvider = identityEid('provider', ['claude'])
  let codexProvider = identityEid('provider', ['codex'])
  let model = identityEid('model', ['gpt-sol'])
  let claudeHome = `${dir}/.claude-teams`
  let codexHome = `${dir}/.codex`
  let commands: string[] = []
  let codexThread = '01a27a82-7328-7832-9a64-23796adeae88'
  let codexArgs: string[] = []
  let instruction = ''
  let errors: unknown[] = []
  let settled = () => Promise.resolve()
  let detach = detached((release) => {
    settled = release
  })
  try {
    await g.apply([
      ...standing('S1', 'E1', 'hours'),
      { entity: { eid: claudeProvider }, provider: { name: 'claude' } },
      {
        entity: { eid: accountEid(claudeHome) },
        account: { home: claudeHome, provider: claudeProvider, offered: true },
      },
      {
        entity: { eid: codexProvider },
        provider: { name: 'codex', transport: 'process' },
        using: { model },
      },
      {
        entity: { eid: accountEid(codexHome) },
        account: { home: codexHome, provider: codexProvider },
      },
      { entity: { eid: model }, model: { name: 'gpt-sol' } },
      { ...link(codexProvider, 'serves', model), serves: { name: 'gpt-sol' } },
      { entity: { eid: 'S1' }, session: { id: 'claude-thread' } },
      {
        entity: { eid: mint() },
        entry: { session: 'S1' },
        content: { body: 'obsolete text' },
      },
      {
        entity: { eid: mint() },
        entry: { session: 'S1' },
        checkpoint: {},
        notice: {},
        content: { body: 'checkpoint with the outstanding work' },
      },
      {
        entity: { eid: mint() },
        entry: { session: 'S1' },
        output: { source: 'S1' },
        content: { body: 'The file has been edited.' },
      },
    ])
    await start(g, 'S1', {
      dir,
      cwd: dir,
      env: { HOME: dir },
      usage: dir,
      clock: clock(ACCOUNT_TIME),
      adapters: { claude, codex },
      detach,
      report: (error) => void errors.push(error),
      launch: async (store, spec, opts) => {
        commands.push(spec.command)
        assert(commands.length <= 2)
        if (spec.command != 'codex') return playing(store, spec, opts)
        codexArgs = spec.args ?? []
        instruction = spec.stdin ?? ''
        // Each request's own usage is in the rollout Codex keeps; its stream
        // ends with the whole thread's.
        await Deno.mkdir(`${codexHome}/sessions/2026/11/15`, {
          recursive: true,
        })
        let started = Date.now()
        await Deno.writeTextFile(`${dir}/S1.started`, String(started))
        await Deno.writeTextFile(
          `${codexHome}/sessions/2026/11/15/rollout-1-${codexThread}.jsonl`,
          [[10, 1], [20, 2]].map(([input_tokens, output_tokens], i) =>
            JSON.stringify({
              type: 'token_usage_record',
              timestamp: new Date(started + i).toISOString(),
              payload: {
                response_id: `r${i}`,
                usage: { input_tokens, output_tokens },
              },
            }) + '\n'
          ).join(''),
        )
        await Deno.writeTextFile(
          `${dir}/S1.out`,
          [
            { type: 'thread.started', thread_id: codexThread },
            {
              type: 'item.completed',
              item: { type: 'agent_message', text: 'Continued on Codex.' },
            },
            {
              type: 'turn.completed',
              usage: { input_tokens: 900, output_tokens: 90 },
            },
          ].map((line) => JSON.stringify(line)).join('\n') + '\n',
          { append: true },
        )
        await store.apply([{
          entity: { eid: 'S1' },
          process: { pid: 2, command: spec.command },
          exit: { code: 0 },
        }])
        return { eid: 'S1', pid: 2, done: Promise.resolve(0), elapsed: () => 0 }
      },
    })
    await settled()
    assertEquals(errors, [])
    assertEquals(commands, [STANDIN.command, 'codex'])
    assertEquals(codexArgs.slice(0, 2), ['exec', '--json'])
    assertEquals(codexArgs.at(-1), '-')
    assertStringIncludes(instruction, 'checkpoint with the outstanding work')
    assertStringIncludes(instruction, 'The file has been edited.')
    assert(!instruction.includes('obsolete text'))
    let [row] = await g.get(['S1'])
    assertEquals(comp(row, 'session').id, codexThread)
    let counted = (await entries(g)).map((b) => comp(b, 'usage')?.input_tokens)
    assertEquals(counted.filter((n) => [10, 20, 900].includes(Number(n))), [
      10,
      20,
    ])
    assert(
      (await entries(g)).some((b) =>
        comp(b, 'content')?.body == 'Continued on Codex.'
      ),
    )
    assertEquals((await planWaits(g)).size, 0)
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
})

test('a clean run ends with no failure', async () => {
  assertEquals(await standin('clean'), [undefined, undefined, [], []])
})

test("a run its plan's limit ends says so, is no failure, and its reading is its own provider's", async () => {
  assertEquals(await standin('limit'), [
    'Plan limit reached',
    `the provider's plan limit ended the run: ${LIMIT}`,
    [],
    [STANDIN.provider],
  ])
})

test('a run its content filter refused says so, and is no failure', async () => {
  assertEquals(await standin('filtered'), [
    'Provider refused the content',
    `the provider's content filter refused the run: ${FILTERED}`,
    [],
    [],
  ])
})

test('a refused run names the refusal, not the last line of stderr', async () => {
  let ended = 'the provider exited 1: API Error: 500 overloaded'
  assertEquals(await standin('refusal'), [
    'Provider exited 1',
    ended,
    [`run ended: Error: a spawned run ended: ${ended}`],
    [],
  ])
})

test("a crashed run names its signal, and what it last said on stderr is its bug's cause, not its message", async () => {
  let how = 'the provider was ended by SIGKILL (exit 137)'
  assertEquals(await standin('crash'), [
    'Provider exited 137',
    `${how}: out of memory`,
    [`run ended: Error: a spawned run ended: ${how} / out of memory`],
    [],
  ])
})

test('a run killed at its memory cap names the cap', async () => {
  let ended = "the provider was ended by SIGKILL (exit 137) at its session's " +
    "memory cap: the kernel's OOM killer ended 3 processes in the run"
  assertEquals(await standin('capped'), [
    'Provider exited 137',
    ended,
    [`run ended: Error: a spawned run ended: ${ended}`],
    [],
  ])
})

test('a run that played a recording says how it ended, and is not told', async () => {
  let ended = 'the provider exited 1: API Error: 500 overloaded'
  assertEquals(await standin('refusal', true), [
    'Provider exited 1',
    ended,
    [],
    [],
  ])
})

test("a recording's plan reading is kept of no plan", async () => {
  assertEquals((await standin('limit', true))[3], [])
})

let said = [
  { type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }] } },
  { type: 'result', usage: { output_tokens: 3 } },
]

test('a pass that fails is taken up again where the transcript stands', async () => {
  let { g, dir, close } = await logged(said)
  try {
    // The first write finds the store locked past its busy timeout.
    let locked = true
    let flaky: Graph = {
      ...g,
      apply: ((b, o) => {
        if (!locked) return g.apply(b, o)
        locked = false
        throw new Error('database is locked')
      }) as Graph['apply'],
    }
    let told: unknown[] = []
    await follow(flaky, 'S1', claude.read, {
      dir,
      poll: 1,
      report: (e) => told.push(e),
    })
    assertEquals(told.length, 1)
    let got = await entries(g)
    assertEquals(comp(got[1], 'content').body, 'hi')
    assertEquals(comp(got.at(-1), 'stop'), {})
  } finally {
    close()
  }
})

let finishing = await (async () => {
  let { g, dir, close } = await logged(said)
  await g.apply([
    { entity: { eid: 'work' }, task: {}, claim: { session: 'S1' } },
  ])
  let failed = false
  let told: unknown[] = []
  let flaky: Graph = {
    ...g,
    apply: ((rows, o) => {
      if (!failed && rows.some((b) => b.comment)) {
        failed = true
        throw new Error('database is locked')
      }
      return g.apply(rows, o)
    }) as Graph['apply'],
  }
  try {
    await follow(flaky, 'S1', claude.read, {
      dir,
      poll: 0,
      report: (error) => told.push(error),
    })
    let [report] = await g.read('.comment.target=work&*')
    return {
      errors: told.length,
      report: String(comp(report, 'doc')?.body ?? ''),
      log: await Deno.stat(`${dir}/S1.out`).catch(() => null),
    }
  } finally {
    close()
  }
})()
test('a completion write that fails is retried before the log is cleaned', () => {
  assertEquals(finishing.errors, 1)
  assert(finishing.report.includes('hi'))
  assertEquals(finishing.log, null)
})

let continuation = await (async () => {
  let { g, dir, close } = await logged(said)
  await finish(g, 'S1')
  await g.apply([
    {
      entity: { eid: 'S1' },
      session: { id: 'provider-thread' },
      brief: { text: 'The first run finished.' },
    },
    {
      entity: { eid: 'E2' },
      entry: { session: 'S1' },
      content: { body: 'Continue the work.' },
      using: FAKE,
    },
  ])
  try {
    let run = await start(g, 'S1', {
      dir,
      cwd: dir,
      adapters: { fake: claude },
      launch: launching().launch,
      signal: AbortSignal.abort(),
    })
    let [row] = await g.get(['S1'], ['brief'])
    return { run, brief: row?.brief }
  } finally {
    close()
  }
})()
test('a continued run drops its earlier final account', () => {
  assert(continuation.run)
  assertEquals(continuation.brief, undefined)
})

test('a run that ended while nobody read its log is read to its end on start-up', async () => {
  let { g, dir, close } = await logged(said)
  try {
    await resume(g, { dir, adapters: { fake: claude } })
    let got = await until(async () => {
      let e = await entries(g)
      return comp(e.at(-1), 'stop') && e
    }, 'the ending')
    assertEquals(comp(got[1], 'content').body, 'hi')
  } finally {
    close()
  }
})

test('start-up records an unanswered exit even without its output file', async () => {
  let { g, dir, close } = await logged([], 1)
  let watcher = mint()
  let releases: (() => Promise<void>)[] = []
  let detach = detached((release) => void releases.push(release))
  try {
    Deno.removeSync(`${dir}/S1.out`)
    await g.apply([
      { entity: { eid: watcher }, process: { pid: 1 }, exit: {} },
      {
        entity: { eid: 'S1' },
        session: { ended: true },
        process: { watcher, request: 'E1' },
      },
    ])
    await resume(g, {
      dir,
      adapters: { fake: claude },
      detach,
      report: () => {},
    })
    for (let release of releases) await release()
    let stops = (await entries(g)).filter((row) => row.stop)
    assertEquals(stops.map((row) => comp(row, 'ask').through), ['E1'])
    releases.length = 0
    await resume(g, { dir, adapters: { fake: claude }, detach })
    assertEquals(releases.length, 0)
  } finally {
    close()
  }
})

test('a run carried on and ended once is over: a start-up does not report it again', async () => {
  let { g, dir, close } = await logged(said)
  let releases: (() => Promise<void>)[] = []
  let detach = detached((release) => void releases.push(release))
  try {
    Deno.removeSync(`${dir}/S1.out`)
    await g.apply([
      { entity: { eid: 'work' }, task: {}, claim: { session: 'S1' } },
      {
        entity: { eid: 'E2' },
        entry: { session: 'S1' },
        content: { body: 'Continue the work.' },
        using: FAKE,
      },
      // One ending, after both requests, that names the first.
      {
        entity: { eid: 'E3' },
        entry: { session: 'S1' },
        ask: { through: 'E1' },
        stop: {},
      },
    ])
    await resume(g, { dir, adapters: { fake: claude }, detach })
    for (let release of releases) await release()
    assertEquals(await g.read('.comment.target=work'), [])
  } finally {
    close()
  }
})

test('start-up does not use an older watcher’s exit to answer a later request', async () => {
  let { g, dir, close } = await logged([], 1)
  let watcher = mint()
  let releases: (() => Promise<void>)[] = []
  let detach = detached((release) => void releases.push(release))
  let told: string[] = []
  try {
    await g.apply([
      { entity: { eid: watcher }, process: { pid: 1 }, exit: {} },
      { entity: { eid: 'S1' }, process: { watcher } },
      {
        entity: { eid: mint() },
        entry: { session: 'S1' },
        ask: { through: 'E1' },
        stop: {},
      },
      {
        entity: { eid: mint() },
        entry: { session: 'S1' },
        content: { body: 'Carry on.' },
        using: FAKE,
      },
    ])
    await resume(g, {
      dir,
      adapters: { fake: claude },
      detach,
      report: heard(told),
    })
    for (let release of releases) await release()
    assertEquals((await entries(g)).filter((row) => row.stop).length, 1)
    assertEquals(told, [])
  } finally {
    close()
  }
})

test('a host that closes waits out the reader a run left going', async () => {
  let { g, dir, close } = await logged(said)
  let releases: (() => Promise<void>)[] = []
  let detach = detached((release) => void releases.push(release))
  try {
    await resume(g, { dir, adapters: { fake: claude }, detach })
    for (let release of releases) await release()
    assertEquals(comp((await entries(g)).at(-1), 'stop'), {})
  } finally {
    close()
  }
})

test('the reader of a run still going ends as its host stops, mid-pause', async () => {
  let { g, dir, close } = await logged(said)
  await g.apply([{ entity: { eid: 'S1' }, exit: null }])
  let stop = new AbortController()
  try {
    let reading = follow(g, 'S1', claude.read, {
      dir,
      poll: 3_600_000,
      signal: stop.signal,
    })
    await until(async () => (await entries(g)).length > 1, 'the lines')
    stop.abort()
    await reading
  } finally {
    close()
  }
})

test("the plan limits a run's log reports are kept as its provider's reading for its account, taken when the line before was written", async () => {
  let at = '2026-11-11T20:00:19.278Z'
  let week = { utilization: 0.82, resetsAt: 1794913200, status: 'allowed' }
  let { g, dir, close } = await logged([
    { type: 'system', subtype: 'init', model: 'claude-fable-5-2' },
    { ...said[0], timestamp: at },
    {
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'allowed',
        unifiedWindows: {
          seven_day: week,
          seven_day_overage_included: { ...week, utilization: 0.06 },
        },
      },
    },
    said[1],
  ])
  try {
    await resume(g, {
      dir,
      adapters: { fake: claude },
      env: { CLAUDE_CONFIG_DIR: '/u/.claude-work' },
    })
    let rows = await until(
      async () => {
        let rows = await g.read('.rate_limit *') as Bundle[]
        return rows.length > 1 ? rows : undefined
      },
      'the readings',
    )
    let kept = {
      provider: FAKE.provider,
      account: accountEid('/u/.claude-work'),
      window: 10080,
      resets: '2026-11-17T11:00:00.000Z',
      at,
    }
    // The plan's week, and beside it its limit on the model the log said
    // answers it.
    let model = identityEid('model', ['claude-fable-5-2'])
    assertEquals(
      rows!.map((r) => comp(r, 'rate_limit')).sort((a, b) =>
        Number(b.used) - Number(a.used)
      ),
      [{ ...kept, used: 82 }, { ...kept, used: 6, model }],
    )
  } finally {
    close()
  }
})

// A run is watched four times a second while its transcript grows, and a
// session's computed status and cost read every entry of it.
let ENTRIES = 200
let watched = stepping()
let long = await (async () => {
  let s = storage(watched.driver, host, { derived: sessionDerived(host) })
  s.install()
  let g = graph({
    storage: s,
    vocab: host,
    plugins: [sessions(), processes()],
  })
  await g.apply(asking('S1', 'E1', 'do it'))
  await g.apply(Array.from({ length: ENTRIES }, (_, n) => ({
    entity: { eid: `said-${n}` },
    entry: { session: 'S1' },
    content: { body: 'said' },
    output: { source: 'S1' },
  })))
  await g.apply([{
    entity: { eid: 'S1' },
    process: { pid: 1, command: 'fake' },
    exit: { code: 0 },
  }])
  return g
})()

test('a run is asked how it stands without reading its transcript', async () => {
  let before = watched.steps()
  await down(long, 'S1')
  let steps = watched.steps() - before
  assert(steps < ENTRIES, `${steps} steps`)
})

// A separate graph prepares the native exclusion scenario before assertions.
let nativeExclusion = await (async () => {
  let { g } = tracked()
  await g.apply(asking('S-native', 'E-native', 'fix it'))
  await g.apply([{ entity: { eid: 'S-native' }, native: {} }])
  let request = await asked(g, 'S-native')
  let launched = false
  let run = await start(g, 'S-native', {
    launch: () => {
      launched = true
      throw Error('wrong runner')
    },
  })
  return Object.freeze({ request, run, launched })
})()

test('native graph sessions are never launched by the outside adapter', () => {
  assertEquals(nativeExclusion.request, null)
  assertEquals(nativeExclusion.run, null)
  assertEquals(nativeExclusion.launched, false)
})
