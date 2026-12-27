import { type Frame, subscriptions } from '@yaks/api'
import { type Bundle, graph, mint } from '@yaks/graph'
import { readDeletions } from '@yaks/graph/trash'
import { appRoles, memberDoc } from './mod.ts'
import { abilityQuery, newAbility } from './ability.ts'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { equal, test, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let ref = { type: 'string', ref: 'entity' }
let vocab = loadVocab([memberDoc, {
  $defs: {
    team: { component: true, properties: { coach: ref } },
    player: { component: true, properties: { team: ref } },
    practice: { component: true, properties: { team: ref } },
    scan: { component: true, properties: { of: ref } },
    paper: {
      component: true,
      properties: { area: { type: 'string' }, file: ref },
    },
  },
}])
let [
  app,
  coachA,
  coachB,
  teamA,
  teamB,
  playerA,
  playerB,
  practiceB,
  coach,
  scheduler,
  extra,
] = Array.from({ length: 11 }, mint)
let roles = ['coach', 'scheduler']
let g = graph({
  vocab,
  storage: storage(open(':memory:'), vocab),
  plugins: [appRoles({ app, vocab, holder: () => undefined })],
})
let row = (eid: string, parts: Omit<Bundle, 'entity'>): Bundle => ({
  entity: { eid },
  ...parts,
})
await g.apply([
  row(app, { access: { mode: 'private' } }),
  row(teamA, { team: { coach: coachA } }),
  row(teamB, { team: { coach: coachB } }),
  row(playerA, { player: { team: teamA } }),
  row(playerB, { player: { team: teamB } }),
  row(practiceB, { practice: { team: teamB } }),
  row(coach, { app_role: { name: 'coach', level: 'editor' } }),
  row(scheduler, { app_role: { name: 'scheduler', level: 'viewer' } }),
  row(mint(), {
    app_ability: {
      role: coach,
      act: 'read',
      query: '.player.team.team.coach=me',
    },
  }),
  row(extra, {
    app_ability: { role: scheduler, act: 'read', query: '.practice' },
  }),
])

test('a coaching subscription follows the union when a team or ability changes', async () => {
  let sub = subscriptions(g)
  let frames: Frame[] = []
  let to = (frame: Frame) => {
    frames.push(frame)
  }
  let seen = new Set<string>()
  let take = () => {
    for (let frame of frames.splice(0)) {
      if (frame.reset) seen.clear()
      for (let eid of frame.gone ?? []) seen.delete(eid)
      for (let row of frame.bundles ?? []) seen.add(row.entity.eid)
    }
    return [...seen].sort()
  }
  try {
    await sub.open(to, 'coaching', '.player|.practice', {
      person: coachA,
      level: 'editor',
      roles,
    })
    equal(take(), [playerA, practiceB].sort())
    await g.apply([row(teamB, { team: { coach: coachA } })])
    await sub.check()
    equal(take(), [playerA, playerB, practiceB].sort())
    await g.apply([row(extra, { tombstone: {} })])
    await sub.check()
    equal(take(), [playerA, playerB].sort())
    await g.apply([row(teamA, { team: { coach: coachB } })])
    await sub.check()
    equal(take(), [playerB])
  } finally {
    await sub.drop(to)
  }
})

// A team of its own, so what the case above moves does not bear on this one.
let [skipper, mineTeam, otherTeam, mine, theirs] = Array.from(
  { length: 5 },
  mint,
)
await g.apply([
  row(mineTeam, { team: { coach: skipper } }),
  row(otherTeam, { team: { coach: coachB } }),
  row(mine, { player: { team: mineTeam } }),
  row(theirs, { player: { team: otherTeam } }),
])

test("a role holder's write names the deleted rows their roles read", async () => {
  let made = await g.apply(
    [mine, theirs].map((eid) => ({ entity: { eid }, $delete: true })),
  )
  let out = await readDeletions(g, made, {
    person: skipper,
    level: 'editor',
    roles: ['coach'],
  })
  equal([out.rows.map((b) => b.entity.eid), out.unread], [[mine], 1])
})

// Files two areas keep, each named by a paper of its area.
let [filer, budget, songs, budgetScan] = Array.from({ length: 4 }, mint)
await g.apply([
  row(budget, { scan: {} }),
  row(songs, { scan: {} }),
  row(budgetScan, { scan: { of: budget } }),
  row(mint(), { paper: { area: 'finance', file: budget } }),
  row(mint(), { paper: { area: 'worship', file: songs } }),
  row(filer, { app_role: { name: 'finance', level: 'viewer' } }),
  ...['.scan&.papers.paper.area=finance', '.scan.of.papers.paper.area=finance']
    .map((query) =>
      row(mint(), { app_ability: { role: filer, act: 'read', query } })
    ),
])

test('a role reads the files the rows it is given reference, and no others', async () => {
  let seen = await g.read('.scan', {
    person: mint(),
    level: 'viewer',
    roles: ['finance'],
  })
  equal(seen.map((b) => b.entity.eid).sort(), [budget, budgetScan].sort())
})

test('a new ability naming a word the app does not declare is refused', async () => {
  for (let query of ['.sandwich', '.paper !sandwich']) {
    await throws(
      () => newAbility(vocab, query),
      'no component called sandwich',
    )
  }
})

test('a new ability may name every row, or a back-reference', () => {
  for (let query of ['.entity', '.papers']) newAbility(vocab, query)
})

test('a stored ability still reads after a word it names is retired', () => {
  for (let query of ['.paper !retired', '.paper|.retired', '.entity']) {
    abilityQuery(vocab, query)
  }
})

test('an ability query the store cannot screen rows by is refused', async () => {
  await throws(
    () => abilityQuery(vocab, '.scan&.scans.papers.paper.area=finance'),
    'second',
  )
})
