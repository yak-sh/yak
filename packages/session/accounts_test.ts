// A native session's steps sign in with the account the spawn picker gives,
// and keep it.
import { equal, test } from '@yaks/testing'
import { compose } from '@yaks/cli/host'
import { onDisk } from '@yaks/file/local'
import { mint } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { accountEid } from '@yaks/model'
import { accountFull, accountUsing } from './accounts.ts'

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
  let { graph: g } = await compose({
    db: ':memory:',
    person: 'owner',
    plugins: [
      '@yaks/kernel',
      '@yaks/id',
      '@yaks/file',
      '@yaks/session',
      '@yaks/model',
    ],
  }, ['graph'])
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
    week(teams, 40),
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
  // One no longer offered, or another provider's, is chosen again.
  equal(
    (await sign({ provider: claude, account: 'gone' })).home,
    '/u/.claude-teams',
  )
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
