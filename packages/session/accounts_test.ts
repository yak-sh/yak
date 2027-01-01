// A native session's steps sign in with the account the spawn picker gives,
// and keep it.
import { equal, test } from '@yaks/testing'
import { onDisk } from '@yaks/file/local'
import { graph, mint } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { accountEid } from '@yaks/model'
import { accountFull, accountUsing } from './accounts.ts'
import { sessions } from './plugin.ts'
import { pages, transcripts } from './testing.ts'

const NOW = Date.parse('2026-11-14T00:00:00Z') // three days into the week
let week = (account: string, used: number) => ({
  entity: { eid: mint() },
  rate_limit: {
    provider: identityEid('provider', ['claude']),
    account,
    window: 10080,
    used,
    resets: '2026-11-18T00:00:00Z',
  },
})

// The personal account further under its pace, with a person talking on it;
// the teams account under its pace too.
let box = async () => {
  let g = graph({
    vocab: pages,
    storage: transcripts(pages),
    plugins: [sessions()],
  })
  let claude = identityEid('provider', ['claude'])
  let codex = identityEid('provider', ['openai'])
  let own = accountEid('/u/.claude'), teams = accountEid('/u/.claude-teams')
  let [file] = await onDisk(g, `/u/.claude/projects/-w/${mint()}.jsonl`)
  await g.apply([
    {
      entity: { eid: claude },
      provider: { name: 'claude', transport: 'process' },
    },
    { entity: { eid: codex }, provider: { name: 'openai', transport: 'http' } },
    ...[['/u/.claude', own], ['/u/.claude-teams', teams]].map((
      [home, eid],
    ) => ({
      entity: { eid },
      account: { home, provider: claude, offered: true },
    })),
    week(own, 20),
    week(teams, 30),
    file,
    {
      entity: { eid: mint() },
      session: { transcript: file.entity.eid, operator: true },
    },
  ], { trusted: true })
  let sign = (using: Record<string, unknown>) => accountUsing(g, using, NOW)
  return { g, claude, codex, own, teams, sign }
}

test("a native step takes another account with room over the person's own", async () => {
  let { claude, teams, sign } = await box()
  equal(await sign({ provider: claude, model: 'm' }), {
    using: { provider: claude, model: 'm', account: teams },
    home: '/u/.claude-teams',
  })
})

test('a native step keeps the offered account its session already has while it has room', async () => {
  let { g, claude, own, teams, sign } = await box()
  equal(await sign({ provider: claude, account: own }), {
    using: { provider: claude, account: own },
    home: '/u/.claude',
  })
  // One whose five hours are spent gives way to another with room.
  await g.apply([{
    entity: { eid: mint() },
    rate_limit: { ...week(own, 100).rate_limit, window: 300 },
  }])
  equal(await sign({ provider: claude, account: own }), {
    using: { provider: claude, account: teams },
    home: '/u/.claude-teams',
  })
  // Running work goes on there past where new work stops, its cache with it.
  await g.apply([{
    entity: { eid: mint() },
    rate_limit: { ...week(teams, 92).rate_limit, window: 300 },
  }])
  let on = { provider: claude, account: teams }
  equal(
    (await accountUsing(g, on, NOW, undefined, undefined, true)).home,
    '/u/.claude-teams',
  )
  equal((await accountUsing(g, on, NOW)).spent?.startsWith('No eligible'), true)
  // At the account's hard limit running work leaves too, warm or not.
  await g.apply([{
    entity: { eid: mint() },
    rate_limit: {
      ...week(teams, 100).rate_limit,
      window: 300,
      at: '2026-11-13T23:30:00Z',
    },
  }])
  equal(
    (await accountUsing(g, on, NOW, undefined, undefined, true)).spent
      ?.startsWith('No eligible'),
    true,
  )
  await g.apply([{
    entity: { eid: mint() },
    rate_limit: {
      ...week(teams, 5).rate_limit,
      window: 300,
      at: '2026-11-13T23:59:00Z',
    },
  }])
  // One no longer offered, or another provider's, is chosen again.
  equal(
    (await sign({ provider: claude, account: 'gone' })).home,
    '/u/.claude-teams',
  )
})

test('a native step goes on over pace on its account, told how far, up to a hard limit', async () => {
  let { g, claude, own, teams } = await box()
  let sign = (using: Record<string, unknown>, continuing = false) =>
    accountUsing(g, using, NOW, undefined, undefined, continuing)
  let over = (account: string, used: number, at = '2026-11-13T23:00:00Z') => ({
    ...week(account, used),
    rate_limit: { ...week(account, used).rate_limit, at },
  })
  await g.apply([over(own, 45), over(teams, 45)])
  // It is told how far over pace it runs, for its meter line.
  equal(await sign({ provider: claude, account: teams }, true), {
    using: { provider: claude, account: teams },
    home: '/u/.claude-teams',
    over: { account: '.claude-teams', points: 2, left: 18 },
  })
  // Work a person waits on isn't held to pace, so it is told nothing of it.
  equal(
    (await sign({ provider: claude, account: teams, realtime: true }, true))
      .over,
    undefined,
  )
  // The account a person's live session runs on is theirs: a run there has
  // only a few points to finish in.
  equal((await sign({ provider: claude, account: own }, true)).over, {
    account: '.claude',
    points: 2,
    left: 3,
  })
  // Pace decides where new work starts, a fork or resume of the session too:
  // none over it finds room.
  equal(
    (await sign({ provider: claude })).spent?.startsWith('No eligible'),
    true,
  )
  equal(
    (await sign({ provider: claude, account: teams })).spent?.startsWith(
      'No eligible',
    ),
    true,
  )
  await g.apply([
    over(own, 49, '2026-11-13T23:20:00Z'),
    over(teams, 62, '2026-11-13T23:20:00Z'),
  ])
  equal(
    (await sign({ provider: claude, account: teams }, true)).over,
    { account: '.claude-teams', points: 19, left: 1 },
  )
  equal(
    (await sign({ provider: claude, account: own }, true)).spent?.startsWith(
      'No eligible',
    ),
    true,
  )
  await g.apply([over(teams, 64, '2026-11-13T23:30:00Z')])
  equal(
    (await sign({ provider: claude, account: teams }, true)).spent?.startsWith(
      'No eligible',
    ),
    true,
  )
})

test("a reset the person's own account holds is room for new work until their reserve", async () => {
  let { g, claude, own, teams } = await box()
  let reset = mint()
  let sign = async () => (await accountUsing(g, { provider: claude }, NOW)).home
  let used = (account: string, n: number, at: string) => ({
    ...week(account, n),
    rate_limit: { ...week(account, n).rate_limit, at },
  })
  await g.apply([
    used(own, 60, '2026-11-13T22:00:00Z'),
    used(teams, 60, '2026-11-13T22:00:00Z'),
  ])
  equal(await sign(), undefined)
  await g.apply([{
    entity: { eid: reset },
    plan_reset: { account: own, expires: '2026-11-15T00:00:00Z' },
  }])
  equal(await sign(), '/u/.claude')
  await g.apply([used(own, 95, '2026-11-13T23:00:00Z')])
  equal(await sign(), undefined)
  // Used, it is no longer room.
  await g.apply([
    used(own, 60, '2026-11-13T23:30:00Z'),
    { entity: { eid: reset }, plan_reset: { used_at: '2026-11-13T23:30:00Z' } },
  ])
  equal(await sign(), undefined)
})

test('a provider that runs no local CLI keeps its using and names no account', async () => {
  let { codex, sign } = await box()
  equal(await sign({ provider: codex, model: 'sol' }), {
    using: { provider: codex, model: 'sol' },
  })
})

test('a native step with no account with room is refused as a spent plan, never signed in with a withdrawn login', async () => {
  let { g, claude, own, teams } = await box()
  await g.apply([{ entity: { eid: own }, account: { offered: false } }])
  let login = () => '/u/.claude'
  let sign = (using: Record<string, unknown>) =>
    accountUsing(g, using, NOW, undefined, login)
  equal(
    (await sign({ provider: claude, account: own })).home,
    '/u/.claude-teams',
  )
  await g.apply([{
    entity: { eid: mint() },
    rate_limit: { ...week(teams, 100).rate_limit, window: 300 },
  }])
  equal(await sign({ provider: claude, account: own }), {
    using: { provider: claude },
    spent:
      'No eligible account has plan capacity. .claude-teams has used 100% of its five hours.',
  })
  await g.apply([{ entity: { eid: teams }, account: { offered: false } }])
  equal(
    (await sign({ provider: claude })).spent,
    'No claude account is offered to runs, and /u/.claude is withdrawn from them.',
  )
  // A login not withdrawn is still the CLI's own, with none offered.
  await g.apply([{ entity: { eid: own }, account: { offered: null } }])
  equal(await sign({ provider: claude }), { using: { provider: claude } })
})

test('a woken run on an account since withdrawn has none to go on with', async () => {
  let { g, claude, own, teams } = await box()
  await g.apply([{ entity: { eid: own }, account: { offered: false } }])
  equal(await accountFull(g, { provider: claude, account: own }, NOW), true)
  equal(await accountFull(g, { provider: claude, account: teams }, NOW), false)
})

test('a provider that spends another plan asks nothing once a window of that plan is used up', async () => {
  let { g, codex, sign } = await box()
  let plan = identityEid('provider', ['codex'])
  let reading = mint()
  let read = (used: number) => ({
    entity: { eid: reading },
    rate_limit: {
      provider: plan,
      account: accountEid('/u/.codex'),
      window: 10080,
      used,
      resets: '2026-11-18T00:00:00Z',
    },
  })
  await g.apply([
    { entity: { eid: plan }, provider: { name: 'codex' } },
    {
      entity: { eid: codex },
      provider: { name: 'openai', transport: 'http', plan },
    },
    read(99),
  ])
  equal((await sign({ provider: codex })).spent, undefined)
  await g.apply([read(100)])
  equal(
    (await sign({ provider: codex })).spent,
    "codex's plan has used 100% of a window that resets " +
      '2026-11-18T00:00:00.000Z; past its limit every request spends paid credits.',
  )
  // Once the window resets, it asks again.
  let reset = read(100)
  await g.apply([{
    ...reset,
    rate_limit: { ...reset.rate_limit, resets: '2026-11-13T00:00:00Z' },
  }])
  equal((await sign({ provider: codex })).spent, undefined)
})
