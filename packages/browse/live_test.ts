// The cache derivations: what the field pickers read out of the live
// world. Pure functions of the cache signal — no DOM, no socket.
import { tick, until } from './testing.ts'
import { clock, test as preparedTest } from '@yaks/testing'
import { resetArchetypesForTest } from './live_archetypes.ts'

// Each case owns a clean tab. Leave its client lazy: pure cache derivations
// need none, and socket/route fixtures already boot their own replica.
let test: typeof preparedTest = (name, body, options) =>
  preparedTest(name, async () => {
    clearForTest()
    resetArchetypesForTest()
    try {
      await body()
    } finally {
      clearForTest()
      resetArchetypesForTest()
    }
  }, options)
import {
  aggValue,
  agreementProbe,
  applyLocal,
  assertAgree,
  backlinks,
  base,
  boardAll,
  boardPost,
  boardsOver,
  boardTally,
  boardTasks,
  byWarmth,
  cache,
  census,
  chatFor,
  clearForTest,
  clearResolved,
  clientSubscription,
  commentCount,
  commentsOn,
  config,
  deps,
  domains,
  ent,
  findEid,
  foldFor,
  gated,
  goneId,
  hostFrom,
  jobOf,
  landSub,
  loaded,
  myCamera,
  myCursor,
  myMode,
  openDeps,
  parents,
  pinned,
  predsToQuery,
  projects,
  queryEids,
  querySubscription,
  relations,
  repoUrl,
  resetSignals,
  resolveGen,
  resolvingId,
  ROW,
  row,
  serverEid,
  serverName,
  shown,
  sieve,
  subEids,
  subscriptionChecks,
  subscriptionState,
  topZ,
  unsubscribe,
  useClock,
  useRoute,
  useSocket,
} from './live.ts'
import { quiet } from './live_client.ts'
import { edgeEid, link } from './edge.ts'
import { type Ask, held as owned, host } from './host_testing.ts'
import { EXISTS, parseQuery, type Pred, PROJECT, resolveRefs } from './query.ts'
import { type Change, type Ent } from './types.ts'
import { effect } from '@preact/signals-core'
import {
  assertEquals,
  assertNotStrictEquals,
  assertStrictEquals,
  assertThrows,
} from '@std/assert'

// What a mounted view holds, each held by a component of its own (owned).
let holding = new Map<Pred[], (() => void)[]>()
let holdQuery = (preds: Pred[], source?: string) => {
  holding.set(preds, [
    ...holding.get(preds) ?? [],
    owned({ query: preds, source }),
  ])
  return queryEids(preds)
}
let dropQuery = (preds: Pred[]) => holding.get(preds)?.pop()?.()
let boardSub = (board: Ent) => owned({ board })
let routeSub = (entity: string, fields?: string) => owned({ entity, fields })
let rowsSub = (rows: string[]) => owned({ rows })
let holdCommentCount = (comments: string) => owned({ comments })

// One tab supplies these independent reactive fixtures. Tests keep the live
// patches and observer assertions; seeding and subscription ownership happen once.
clearForTest()
cache.value = {
  assignee: {
    entity: { eid: 'assignee', num: 1, prefix: 'U' },
    person: { eid: 'assignee' },
  },
  assigned: {
    entity: { eid: 'assigned', num: 2, prefix: 'T' },
    task: { eid: 'assigned' },
    filed: { eid: 'assigned', priority: 1, assignee: 'assignee' },
  },
  reassigned: {
    entity: { eid: 'reassigned', num: 3, prefix: 'T' },
    task: { eid: 'reassigned' },
    filed: { eid: 'reassigned', priority: 1, assignee: 'other' },
  },
  sleeping: {
    entity: { eid: 'sleeping', num: 4, prefix: 'B' },
    board: { eid: 'sleeping', query: '.task.status=open' },
  },
  member: {
    entity: { eid: 'member', num: 5, prefix: 'T' },
    task: { eid: 'member' },
    filed: { eid: 'member', priority: 1 },
  },
  outsider: {
    entity: { eid: 'outsider', num: 6 },
    doc: { eid: 'outsider', title: 'unrelated', body: '' },
  },
  p1: { entity: { eid: 'p1', num: 7, prefix: 'P' }, project: { eid: 'p1' } },
  s1: {
    entity: { eid: 's1', num: 8, prefix: 'S' },
    session: { eid: 's1', id: 'x', actor: 'p1' },
  },
  t1: {
    entity: { eid: 't1', num: 9, prefix: 'T' },
    task: { eid: 't1' },
    claim: { eid: 't1', session: 's1' },
  },
  c2: { entity: { eid: 'c2', num: 10 } },
  other: {
    entity: { eid: 'other', num: 11 },
    doc: { eid: 'other', title: 'o', body: '' },
  },
}
deps.value = []
resetSignals()
let q = resolveRefs(parseQuery('.filed.assignee=assignee'), findEid)
let held = holdQuery(q)
let change = (eid: string) => [
  { eid, name: 'entity', comp: { eid } },
]
landSub({ sub: 'wake:a', changes: change('wake-a'), replace: true })
landSub({ sub: 'wake:b', changes: change('wake-b'), replace: true })
let sleeping = ent('sleeping')
let dropSleeping = boardSub(sleeping)
landSub({
  sub: 'board:sleeping',
  replace: true,
  shadow: true,
  changes: [{ eid: 'member', name: 'entity', comp: { eid: 'member', num: 5 } }],
})

// Prime both reference query handles against the seeded tab.
backlinks('p1')
backlinks('s1')

// The auto-derivation proof: filed.assignee is an {eid} reference with NO
// hand-written index anywhere — yet it is queryable through the same reverse
// index, because the reference list flows from the vocabulary. Adding an {eid} field needs no
// index code (T-17036 done-when).
preparedTest(
  'queryEids indexes any {eid} reference with no bespoke index',
  () => {
    try {
      assertEquals(held.value, ['assigned'])
      // A second assignee joins the reference query immediately.
      applyLocal([{
        eid: 'reassigned',
        name: 'filed',
        comp: { assignee: 'assignee' },
      }])
      assertEquals(held.value.toSorted(), ['assigned', 'reassigned'])
      // Reassigning the original task drops it.
      applyLocal([{
        eid: 'assigned',
        name: 'filed',
        comp: { assignee: 'other' },
      }])
      assertEquals(held.value, ['reassigned'])
    } finally {
      dropQuery(q)
    }
  },
)

let stateRuns = 0, shownRuns = 0, loadedRuns = 0
let stop = [
  effect(() => {
    subscriptionState('wake:a')
    stateRuns++
  }),
  effect(() => {
    shown('wake-a')
    shownRuns++
  }),
  effect(() => {
    loaded('wake-a', 'doc', 'title')
    loadedRuns++
  }),
]

preparedTest('a frame wakes only the readers of its own sub and rows', () => {
  // A frame for the OTHER sub, moving the OTHER row: nothing here re-runs.
  landSub({
    sub: 'wake:b',
    changes: [{ eid: 'wake-b', name: 'doc', comp: { title: 'moved' } }],
  })
  assertEquals([stateRuns, shownRuns, loadedRuns], [1, 1, 1])
  // A frame for this sub carrying this row wakes each reader once.
  landSub({
    sub: 'wake:a',
    changes: [{ eid: 'wake-a', name: 'doc', comp: { title: 'moved' } }],
  })
  assertEquals([stateRuns, shownRuns, loadedRuns], [2, 2, 2])
  for (let s of stop) s()
})

// The render source is the subscription plus each member's own row signal, never
// `cache.value` — so an unrelated ordinary patch (no sub frame, not a member)
// never wakes the board, while a member's own edit does.
preparedTest(
  'a subscribed board sleeps through an unrelated ordinary patch',
  () => {
    let runs = 0
    let stop = effect(() => {
      boardTasks(sleeping)
      runs++
    })
    try {
      assertEquals(runs, 1)
      // An unrelated entity changes: not a member, no sub frame — untouched.
      applyLocal([{ eid: 'outsider', name: 'doc', comp: { title: 'changed' } }])
      assertEquals(runs, 1)
      // A member's own edit wakes the board through its row signal.
      applyLocal([{
        eid: 'member',
        name: 'filed',
        comp: { priority: 5 },
      }])
      assertEquals(runs, 2)
    } finally {
      stop()
      dropSleeping()
      unsubscribe('board:sleeping')
    }
  },
)

preparedTest('backlinks: an unrelated row leaves its readers asleep', () => {
  let runs = 0
  let stop = effect(() => {
    backlinks('p1')
    runs++
  })
  try {
    applyLocal([{ eid: 'other', name: 'doc', comp: { title: 'changed' } }])
    assertEquals(runs, 1)
  } finally {
    stop()
  }
})

let backlinkRuns = 0
let stopBacklinks = effect(() => {
  backlinks('p1')
  backlinkRuns++
})
// backlinks read `.refs=target`, the multi-column reverse-union, through the
// query door (T-18101): every entity referencing this eid across ALL {eid}
// columns of the schema. Parity: the set equals who points here, each with its
// via label; the face wakes only when a referrer starts or stops pointing here —
// never on an unrelated row — and stays correct through a retarget.
preparedTest(
  'backlinks: reverse-union set + via, awake only for its own target',
  () => {
    assertEquals(backlinks('p1'), [{ from: 's1', via: 'session.actor' }])
    assertEquals(backlinks('s1'), [{ from: 't1', via: 'claim.session' }])

    let byFrom = <T extends { from: string }>(b: T[]) =>
      b.toSorted((a, z) => (a.from < z.from ? -1 : 1))
    try {
      // a new referrer through ANY {eid} column wakes it and joins the union
      applyLocal([
        { eid: 'c2', name: 'comment', comp: { target: 'p1' } },
      ])
      assertEquals(backlinkRuns, 2)
      assertEquals(byFrom(backlinks('p1')), [
        { from: 'c2', via: 'comment.target' },
        { from: 's1', via: 'session.actor' },
      ])
      // Retargeting wakes the same reader and removes the old reference.
      applyLocal([{ eid: 's1', name: 'session', comp: { actor: null } }])
      assertEquals(backlinkRuns, 3)
      assertEquals(backlinks('p1'), [{ from: 'c2', via: 'comment.target' }])
    } finally {
      stopBacklinks()
    }
  },
)

// The server-owned text result is already held when the tab's signals reset.
// Seed it alongside the other independent subscriptions, not in the timed act.
let textualQuery = parseQuery('needle')
let textualHost = config.host
config.host = 'browser.test'
let textualSocket = useSocket(quiet)
let textualIds = holdQuery(textualQuery)
let textualSub = querySubscription(textualQuery)!.sub
landSub({
  sub: textualSub,
  replace: true,
  changes: [
    { eid: 'ranked', name: 'entity', comp: { eid: 'ranked', num: 12 } },
    { eid: 'ranked', name: 'doc', comp: { title: 'Server ranking' } },
  ],
})
// A local text hit is not a member until the server says it is.
applyLocal([
  { eid: 'local', name: 'entity', comp: { eid: 'local', num: 13 } },
  { eid: 'local', name: 'doc', comp: { title: 'needle' } },
])
useSocket(textualSocket)
config.host = textualHost
preparedTest(
  'a textual query keeps server membership across a signal reset',
  () => {
    config.host = 'browser.test'
    let socket = useSocket(quiet)
    try {
      resetSignals()
      assertEquals(textualIds.value, ['ranked'])
      assertStrictEquals(queryEids(textualQuery), textualIds)
    } finally {
      dropQuery(textualQuery)
      useSocket(socket)
      config.host = textualHost
    }
  },
)

// Status is DERIVED (D-24102): to make a cache Ent read as done/wip/cancelled,
// give it the mark/claim comp statusOf keys off, not a stored status column.
let mark = (status: string, eid: string): Record<string, unknown> =>
  status == 'done'
    ? { completed: { eid } }
    : status == 'cancelled'
    ? { cancelled: { eid } }
    : status == 'wip'
    ? { claim: { eid, session: 's' } }
    : {}

test('findEid reads an alias off the key that names the entity', () => {
  cache.value = {
    t: { entity: { eid: 't', num: 7 } },
    k: {
      entity: { eid: 'k', num: 0 },
      key: { eid: 'k', of: 't', value: 'desk' },
    },
  }
  assertEquals(findEid('desk'), undefined) // a key of no kind is not a name
  applyLocal([{ eid: 'k', name: 'alias', comp: {} }])
  assertEquals(findEid('desk'), 't')
  applyLocal([{ eid: 'k', name: 'entity', comp: null }])
  assertEquals(findEid('desk'), undefined)
})

test('findEid does not scan or subscribe after indexing', () => {
  let scans = 0
  cache.value = new Proxy({
    indexed: {
      entity: { eid: 'indexed', num: 41, prefix: 'T' },
    },
  }, {
    ownKeys: (target) => {
      scans++
      return Reflect.ownKeys(target)
    },
  })
  assertEquals(findEid('T-41'), 'indexed')
  assertEquals(scans, 1)
  for (let i = 0; i < 100; i++) assertEquals(findEid('T-41'), 'indexed')
  assertEquals(scans, 1)

  let runs = 0
  let stop = effect(() => {
    findEid('T-41')
    runs++
  })
  try {
    applyLocal([{
      eid: 'other',
      name: 'entity',
      comp: { eid: 'other', num: 42, prefix: 'T' },
    }])
    assertEquals(runs, 1)
  } finally {
    stop()
  }
})

// The server id-resolve fallback (T-18102): a token the working-set cache
// can't name resolves through an addressed subscription, async and NAMING-ONLY. A cache hit
// never touches the wire; a miss returns "not yet" without blocking and
// settles on the answer. resolveGen wakes the reader. Each test isolates the
// module-level sidecar with clearResolved and restores the transport seam.
let stubResolve = (
  handler: (
    id: string,
    ask: Ask,
  ) => { eid: string; num: number; kind: string } | null | undefined,
) => {
  let calls: string[] = []
  let wire = host((a) => {
    if (!a.subscribe.startsWith('.entity.eid=')) return
    let id = a.subscribe.slice('.entity.eid='.length).split('&')[0]
    calls.push(id)
    let n = handler(id, a)
    if (n === undefined) return
    return {
      bundles: n ? [{ entity: { eid: n.eid, num: n.num }, [n.kind]: {} }] : [],
    }
  })
  return { calls, wire, restore: wire.free }
}

test('server-resolve: a cache hit never touches the wire', () => {
  clearResolved()
  cache.value = {
    'bbbbbbbb-0000-4000-8000-000000000031': {
      entity: {
        eid: 'bbbbbbbb-0000-4000-8000-000000000031',
        num: 31,
        prefix: 'T',
      },
    },
  }
  resetSignals()
  let f = stubResolve(() => {
    throw new Error('a cache hit must not reach the server')
  })
  try {
    assertEquals(findEid('T-31'), 'bbbbbbbb-0000-4000-8000-000000000031')
    assertEquals(f.calls.length, 0)
  } finally {
    f.restore()
  }
})

test('repoUrl follows task, comment, and session ownership', () => {
  cache.value = {
    project: {
      entity: { eid: 'project', num: 1, prefix: 'P' },
      project: { eid: 'project' },
      repo: {
        eid: 'project',
        path: '/code/widget',
        url: 'https://github.com/acme/widget',
        base_branch: 'main',
      },
    },
    task: {
      entity: { eid: 'task', num: 2, prefix: 'T' },
      task: { eid: 'task' },
      filed: { eid: 'task', priority: 1, project: 'project' },
    },
    session: {
      entity: { eid: 'session', num: 3, prefix: 'S' },
      session: { eid: 'session', id: 'run', actor: 'project' },
    },
    comment: {
      entity: { eid: 'comment', num: 4, prefix: 'C' },
      comment: { eid: 'comment', target: 'session' },
    },
  }
  for (let eid of ['project', 'task', 'session', 'comment']) {
    assertEquals(repoUrl(ent(eid)), 'https://github.com/acme/widget')
  }
})

test('repoUrl follows a session actor', () => {
  cache.value = {
    project: {
      entity: { eid: 'project', num: 1, prefix: 'P' },
      project: { eid: 'project' },
      repo: {
        eid: 'project',
        path: '/tmp/widget',
        url: 'https://github.com/acme/widget',
        base_branch: 'main',
      },
    },
    session: {
      entity: { eid: 'session', num: 2, prefix: 'S' },
      session: { eid: 'session', id: 'run', actor: 'project' },
    },
  }
  assertEquals(repoUrl(ent('session')), 'https://github.com/acme/widget')
})

// A transcript entry speaks for its session's project, so a commit hash in
// its body links (T-19155): the entry itself carries no project column, only
// entry.session.
test('repoUrl follows an entry through its session', () => {
  cache.value = {
    project: {
      entity: { eid: 'project', num: 1, prefix: 'P' },
      project: { eid: 'project' },
      repo: {
        eid: 'project',
        path: '/tmp/widget',
        url: 'https://github.com/acme/widget',
        base_branch: 'main',
      },
    },
    session: {
      entity: { eid: 'session', num: 2, prefix: 'S' },
      session: { eid: 'session', id: 'run', actor: 'project' },
    },
    entry: {
      entity: { eid: 'entry', num: 4 },
      entry: { eid: 'entry', session: 'session', seq: 1 },
    },
  }
  assertEquals(repoUrl(ent('entry')), 'https://github.com/acme/widget')
})

// A cache of task/project rows: `['T', 'Ops']` is a task in domain Ops
// (null = the column is absent), `['P', 'Fable']` a project by title.
let fill = (rows: [string, string | null][]) => {
  cache.value = Object.fromEntries(rows.map(([kind, v], i) => [
    `e${i}`,
    kind == 'T'
      ? {
        entity: { eid: `e${i}`, num: i, created_at: '' },
        task: { eid: `e${i}` },
        filed: { eid: `e${i}`, priority: 1, domain: v },
      }
      : {
        entity: { eid: `e${i}`, num: i, created_at: '' },
        doc: { eid: `e${i}`, title: v ?? '', body: '' },
        project: { eid: `e${i}` },
      },
  ]))
  // A direct cache assignment simulates a seed; bring the query resolver (and the
  // derived indexes) in step with it, the way seedFrom does in production — else
  // a query subscribed by an earlier test keeps its stale, foreign eids.
  resetSignals()
}

// scanFacets derives its lists from the byComp index, not four whole-cache
// scans (D-18055). Parity: every facet output must equal the old cache-scan
// logic, computed inline here as the reference — order included.
test('facets: byComp derivation matches the whole-cache scan', () => {
  cache.value = {
    // projects, nums OUT of order so the num-sort is exercised
    pB: { entity: { eid: 'pB', num: 9, prefix: 'P' }, project: { eid: 'pB' } },
    pA: { entity: { eid: 'pA', num: 2, prefix: 'P' }, project: { eid: 'pA' } },
    // tasks: duplicate + distinct domains, and one with no domain
    t1: {
      entity: { eid: 't1', num: 3, prefix: 'T' },
      task: { eid: 't1' },
      filed: { eid: 't1', priority: 1, domain: 'Ops' },
    },
    t2: {
      entity: { eid: 't2', num: 4, prefix: 'T' },
      task: { eid: 't2' },
      filed: { eid: 't2', priority: 1, domain: 'Eng' },
    },
    t3: {
      entity: { eid: 't3', num: 5, prefix: 'T' },
      task: { eid: 't3' },
      filed: { eid: 't3', priority: 1, domain: 'Ops' },
    },
    t4: {
      entity: { eid: 't4', num: 6, prefix: 'T' },
      task: { eid: 't4' },
      filed: { eid: 't4', priority: 1, domain: null },
    },
    // sessions + an unrelated doc that must touch no facet
    s1: {
      entity: { eid: 's1', num: 7, prefix: 'S' },
      session: { eid: 's1', id: 'r1' },
    },
    s2: {
      entity: { eid: 's2', num: 8, prefix: 'S' },
      session: { eid: 's2', id: 'r2' },
    },
    d1: {
      entity: { eid: 'd1', num: 11 },
      doc: { eid: 'd1', title: 'x', body: '' },
    },
  }
  let g = cache.peek()
  // The OLD whole-cache-scan logic, verbatim, as the reference.
  let refDomains = [
    ...new Set(Object.values(g).flatMap((r) => r.filed?.domain || [])),
  ].sort()
  let refProjects = Object.entries(g).filter(([, r]) => r.project)
    .sort(([, a], [, b]) =>
      (a.entity?.num ?? Infinity) - (b.entity?.num ?? Infinity)
    ).map(([eid]) => eid)

  assertEquals(domains.value, refDomains)
  assertEquals(domains.value, ['Eng', 'Ops'])
  assertEquals(projects().map((e) => e.eid), refProjects)
  assertEquals(projects().map((e) => e.eid), ['pA', 'pB'])
})

test('agreement diagnostics are inert until explicitly enabled', () => {
  config.agreement = false
  cache.value = {
    board: {
      entity: { eid: 'board', num: 1, prefix: 'B' },
      board: { eid: 'board', query: '.task.status=open' },
    },
    task: {
      entity: { eid: 'task', num: 2, prefix: 'T' },
      task: { eid: 'task' },
      filed: { eid: 'task', priority: 1 },
    },
  }
  let time = clock()
  let scheduled = 0
  let prior = useClock({
    ...time,
    after: (ms, callback) => (scheduled++, time.after(ms, callback)),
  })
  try {
    assertEquals(boardTasks(ent('board')).map((e) => e.eid), ['task'])
    assertAgree('board:board', '.task.status=open', ['task'], [])
  } finally {
    useClock(prior)
  }
  assertEquals(scheduled, 0)
  assertEquals(subscriptionChecks(), undefined)
  assertEquals(
    (globalThis as { __subscriptions?: unknown }).__subscriptions,
    undefined,
  )
})

// The render half of T-16929: once a lazy board's entries are in the cache
// (its entrySub streams them there), boardAll — the tasks=false face — matches
// and lists them. `.entry.session=X` is satisfiable only by entries, so a hit
// is proof the partition rendered; the eager path (tasks=true) still excludes
// them, since an entry has no `task` component.
test('a board naming the lazy partition lists its entries', () => {
  cache.value = {
    lazyboard: {
      entity: { eid: 'lazyboard', num: 1, prefix: 'B' },
      board: { eid: 'lazyboard', query: '.entry.session=sess' },
    },
    sess: {
      entity: { eid: 'sess', num: 2, prefix: 'S' },
      session: { eid: 'sess', id: 'abc' },
    },
    e1: {
      entity: { eid: 'e1', num: 3 },
      entry: { eid: 'e1', session: 'sess', seq: 1 },
    },
    e2: {
      entity: { eid: 'e2', num: 4 },
      entry: { eid: 'e2', session: 'sess', seq: 2 },
    },
    elsewhere: {
      entity: { eid: 'elsewhere', num: 5 },
      entry: { eid: 'elsewhere', session: 'other', seq: 1 },
    },
  }
  assertEquals(boardAll(ent('lazyboard')).map((e) => e.eid).sort(), [
    'e1',
    'e2',
  ])
  // The kanban (tasks=true) face carries no non-task entities.
  assertEquals(boardTasks(ent('lazyboard')).map((e) => e.eid), [])
})

test('agreement diagnostics opt in through the named browser probe', () => {
  assertEquals(agreementProbe('?.task&probe=subscriptions'), true)
  assertEquals(agreementProbe('?q=.task&probe=subscriptions'), true)
  assertEquals(agreementProbe('?probe=subscriptions'), true)
  assertEquals(agreementProbe('?v=Board&probe=subscriptions'), true)
  assertEquals(agreementProbe('?probe=other'), false)
  assertEquals(agreementProbe(''), false)
})

test('a replacement frame forgets the prior query set', () => {
  let change = (eid: string) => [
    { eid, name: 'entity', comp: { eid, num: 1 } },
  ]
  landSub({
    sub: 'board:replace',
    changes: change('old'),
    replace: true,
    shadow: true,
  })
  landSub({
    sub: 'board:replace',
    changes: change('new'),
    replace: true,
    shadow: true,
  })
  assertEquals([...(subEids('board:replace') ?? [])], ['new'])
})

// Closing the last consumer is the only moment the cache can leak: the
// departing set is gone from `subMembers` before anyone asks what it held.
test('unsubscribing releases ownership into the single bounded payload floor', () => {
  let ent = (eid: string) => [
    { eid, name: 'entity', comp: { eid, num: 1 } },
  ]
  cache.value = {}
  landSub({
    sub: 'left',
    replace: true,
    changes: [...ent('mine'), ...ent('both')],
  })
  landSub({
    sub: 'right',
    replace: true,
    changes: [...ent('theirs'), ...ent('both')],
  })
  assertEquals(Object.keys(cache.value).toSorted(), ['both', 'mine', 'theirs'])

  unsubscribe('left')
  // The render snapshot refers to the same package RAM retention floor.
  assertEquals(Object.keys(cache.value).toSorted(), ['both', 'mine', 'theirs'])
  assertEquals(subEids('left'), undefined)

  unsubscribe('right')
  assertEquals(Object.keys(cache.value).toSorted(), ['both', 'mine', 'theirs'])
  assertEquals(subEids('right'), undefined)
})

// A shadow subscription rides beside the complete stream, which is still the
// cache's owner — so closing one must take nothing with it.
test('closing a shadow subscription evicts nothing', () => {
  cache.value = {}
  landSub({
    sub: 'watching',
    replace: true,
    shadow: true,
    changes: [{
      eid: 'watched',
      name: 'entity',
      comp: { eid: 'watched', num: 1 },
    }],
  })
  unsubscribe('watching')
  assertEquals(Object.keys(cache.value), ['watched'])
})

test('domains: distinct, sorted, absent ones skipped', () => {
  fill([['T', 'Ops'], ['T', 'Eng'], ['T', 'Ops'], ['T', null], ['P', 'Fable']])
  assertEquals(domains.value, ['Eng', 'Ops'])
})

test('domains: an empty string is not a domain', () => {
  fill([['T', ''], ['T', 'Eng']])
  assertEquals(domains.value, ['Eng'])
})

test('domains: nothing to say about an empty graph', () => {
  fill([])
  assertEquals(domains.value, [])
})

test('projects: project rows only, oldest first, named by doc', () => {
  fill([['T', 'Ops'], ['P', 'Sol'], ['P', 'Fable']])
  assertEquals(projects().map((p) => p.doc?.title), ['Sol', 'Fable'])
})

test('commentCount: every comment aimed at a target counts', () => {
  let comment = (eid: string, target: string) => ({
    comment: { eid, target },
  })
  cache.value = {
    one: comment('one', 'talk'),
    two: comment('two', 'talk'),
    elsewhere: comment('elsewhere', 'other'),
  }
  assertEquals(commentCount('talk').value, 2)
  assertEquals(commentCount('other').value, 1)
  assertEquals(commentCount('silent').value, 0)
})

test('commentCount: cold targets share one graph scan', () => {
  let scans = 0
  cache.value = new Proxy({
    one: { comment: { eid: 'one', target: 'cold_one' } },
    two: { comment: { eid: 'two', target: 'cold_two' } },
  }, {
    ownKeys: (target) => {
      scans++
      return Reflect.ownKeys(target)
    },
  })
  assertEquals(commentCount('cold_one').value, 1)
  assertEquals(commentCount('cold_two').value, 1)
  assertEquals(scans, 1)
})

// commentsOn/commentCount now read the `comment.target` reverse index through the
// query door (T-18101). Parity: the set equals the comments aimed here; the thread
// wakes only when its own target gains, loses, or retargets a comment — never on a
// comment to somewhere else or an unrelated row.
test('comments: reverse-ref set, awake only for its own thread', () => {
  let note = (eid: string, num: number, target: string) => ({
    entity: { eid, num },
    comment: { eid, target },
    doc: { eid, title: '', body: eid },
  })
  cache.value = {
    talk: {
      entity: { eid: 'talk', num: 1 },
      doc: { eid: 'talk', title: 't', body: '' },
    },
    c1: note('c1', 2, 'talk'),
    other: note('other', 3, 'elsewhere'),
  }
  deps.value = []
  resetSignals()
  assertEquals(commentsOn('talk').map((c) => c.eid), ['c1'])
  assertEquals(commentCount('talk').value, 1)

  let runs = 0
  let stop = effect(() => {
    commentsOn('talk')
    runs++
  })
  try {
    // a comment aimed elsewhere leaves this thread asleep
    applyLocal([
      { eid: 'c2', name: 'entity', comp: { eid: 'c2', num: 4 } },
      { eid: 'c2', name: 'comment', comp: { target: 'elsewhere' } },
    ])
    assertEquals(runs, 1)

    // a comment aimed HERE wakes it and joins the set (num-ordered)
    applyLocal([
      { eid: 'c3', name: 'entity', comp: { eid: 'c3', num: 5 } },
      { eid: 'c3', name: 'comment', comp: { target: 'talk' } },
    ])
    assertEquals(runs, 2)
    assertEquals(commentsOn('talk').map((c) => c.eid), ['c1', 'c3'])

    // retargeting c1 away wakes it and drops it — correct through the patch
    applyLocal([{ eid: 'c1', name: 'comment', comp: { target: 'gone' } }])
    assertEquals(runs, 3)
    assertEquals(commentsOn('talk').map((c) => c.eid), ['c3'])
  } finally {
    stop()
  }
})

// boardsOver reads a CONTAINS over `board.query` through the query door (T-18101):
// a board query carries refs as text, so this names every board mentioning the
// target and wakes only when a board's query gains or loses its eid.
test('boardsOver: awake only when a board names or drops the target', () => {
  cache.value = {
    b1: {
      entity: { eid: 'b1', num: 1, prefix: 'B' },
      board: { eid: 'b1', query: '.filed.project=P-9' },
    },
    b2: {
      entity: { eid: 'b2', num: 2, prefix: 'B' },
      board: { eid: 'b2', query: '.task.status=open' },
    },
    plain: {
      entity: { eid: 'plain', num: 3 },
      doc: { eid: 'plain', title: 'x', body: '' },
    },
  }
  deps.value = []
  resetSignals()
  assertEquals(boardsOver('P-9'), ['b1'])

  let runs = 0
  let stop = effect(() => {
    boardsOver('P-9')
    runs++
  })
  try {
    // an unrelated doc patch — asleep
    applyLocal([{ eid: 'plain', name: 'doc', comp: { title: 'y' } }])
    assertEquals(runs, 1)

    // a board that still doesn't mention P-9 — asleep
    applyLocal([{
      eid: 'b2',
      name: 'board',
      comp: { query: '.filed.priority=1' },
    }])
    assertEquals(runs, 1)

    // a new board naming P-9 wakes it and joins the answer
    applyLocal([
      { eid: 'b3', name: 'entity', comp: { eid: 'b3', num: 4 } },
      {
        eid: 'b3',
        name: 'board',
        comp: { query: '.filed.project=P-9&.task.status=open' },
      },
    ])
    assertEquals(runs, 2)
    assertEquals(boardsOver('P-9').toSorted(), ['b1', 'b3'])

    // b1 drops P-9 — wakes, leaves the answer
    applyLocal([{
      eid: 'b1',
      name: 'board',
      comp: { query: '.task.status=wip' },
    }])
    assertEquals(runs, 3)
    assertEquals(boardsOver('P-9'), ['b3'])
  } finally {
    stop()
  }
})

// foldFor owns MEMBERSHIP through the query door (the unique client+board fold)
// and reads its live `statuses` off that fold's own row signal (T-18099). So a
// collapse/expand of MY fold wakes it, its birth/death wakes it, and another
// client's fold or an unrelated row leaves it asleep.
test('foldFor: query membership, live statuses off the row', () => {
  cache.value = {
    f1: {
      entity: { eid: 'f1', num: 1 },
      fold: { eid: 'f1', client: 'me', board: 'B-1', statuses: 'done' },
    },
    fOther: {
      entity: { eid: 'fOther', num: 2 },
      fold: { eid: 'fOther', client: 'you', board: 'B-1', statuses: 'wip' },
    },
    plain: {
      entity: { eid: 'plain', num: 3 },
      doc: { eid: 'plain', title: 'x', body: '' },
    },
  }
  deps.value = []
  resetSignals()
  assertEquals(foldFor('me', 'B-1'), { eid: 'f1', statuses: 'done' })
  assertEquals(foldFor('nobody', 'B-1'), undefined)

  let runs = 0
  let stop = effect(() => {
    foldFor('me', 'B-1')
    runs++
  })
  try {
    // another client's fold on the same board — asleep
    applyLocal([{ eid: 'fOther', name: 'fold', comp: { statuses: 'open' } }])
    assertEquals(runs, 1)

    // an unrelated doc — asleep
    applyLocal([{ eid: 'plain', name: 'doc', comp: { title: 'y' } }])
    assertEquals(runs, 1)

    // MY fold's statuses edit wakes it (off the row signal), new value shows
    applyLocal([{ eid: 'f1', name: 'fold', comp: { statuses: 'done,wip' } }])
    assertEquals(runs, 2)
    assertEquals(foldFor('me', 'B-1')?.statuses, 'done,wip')

    // MY fold dies — membership wakes, the answer clears
    applyLocal([{ eid: 'f1', name: 'entity', comp: null }])
    assertEquals(runs, 3)
    assertEquals(foldFor('me', 'B-1'), undefined)
  } finally {
    stop()
  }
})

// The presence facets (projects) ride the query door now (T-18099), so each
// wakes only when ITS membership changes — a project born — never on a sibling
// facet or an unrelated row.
test('facet reads wake only their own membership', () => {
  cache.value = {
    proj: {
      entity: { eid: 'proj', num: 1, prefix: 'P' },
      project: { eid: 'proj' },
    },
    sess: {
      entity: { eid: 'sess', num: 2, prefix: 'S' },
      session: { eid: 'sess', id: 'sess' },
    },
    plain: {
      entity: { eid: 'plain', num: 3 },
      doc: { eid: 'plain', title: 'plain', body: '' },
    },
  }
  deps.value = []
  resetSignals()
  let runs = { projects: 0 }
  let stops = [
    effect(() => {
      projects()
      runs.projects++
    }),
  ]
  try {
    // an unrelated doc edit touches no facet — all stay asleep
    applyLocal([{ eid: 'plain', name: 'doc', comp: { title: 'changed' } }])
    assertEquals(runs, { projects: 1 })

    // a project born wakes the project census
    applyLocal([{ eid: 'proj2', name: 'project', comp: {} }])
    assertEquals(runs, { projects: 2 })

    // a session born does not
    applyLocal([{ eid: 'sess2', name: 'session', comp: { id: 'sess2' } }])
    assertEquals(runs, { projects: 2 })
  } finally {
    for (let stop of stops) stop()
  }
})

// jobOf reads the claim.session reverse index rather than scanning the cache;
// the answer is the newest claim-bearing task the session holds — unchanged.
test('jobOf: newest claimed task, off the reverse index', () => {
  cache.value = {
    s1: {
      entity: { eid: 's1', num: 1, prefix: 'S' },
      session: { eid: 's1', id: 'x' },
    },
    // two claims by s1; the newer at wins regardless of cache order
    t_old: {
      entity: { eid: 't_old', num: 2, prefix: 'T' },
      task: { eid: 't_old' },
      filed: { eid: 't_old', priority: 1 },
      claim: { eid: 't_old', session: 's1', at: '2026-01-01' },
    },
    t_new: {
      entity: { eid: 't_new', num: 3, prefix: 'T' },
      task: { eid: 't_new' },
      filed: { eid: 't_new', priority: 1 },
      claim: { eid: 't_new', session: 's1', at: '2026-08-01' },
    },
    // a claim by s1 on a non-task entity is skipped (the `r.task` screen)
    d1: {
      entity: { eid: 'd1', num: 4 },
      doc: { eid: 'd1', title: 'note', body: '' },
      claim: { eid: 'd1', session: 's1', at: '2026-12-01' },
    },
    // a claim by another session must not leak in
    s2: {
      entity: { eid: 's2', num: 5, prefix: 'S' },
      session: { eid: 's2', id: 'y' },
    },
    t_other: {
      entity: { eid: 't_other', num: 6, prefix: 'T' },
      task: { eid: 't_other' },
      filed: { eid: 't_other', priority: 1 },
      claim: { eid: 't_other', session: 's2', at: '2026-12-31' },
    },
  }
  assertEquals(jobOf({ eid: 's1' } as Ent), 't_new')
  assertEquals(jobOf({ eid: 's2' } as Ent), 't_other')
})

// myMode reads the subscription.target reverse index; the unique (actor,
// target) row is found, foreign actors are screened, quarantined rows skipped.
test("myMode: this actor's subscription, off the reverse index", () => {
  config.client = 'me_client'
  cache.value = {
    me_client: {
      entity: { eid: 'me_client', num: 1 },
      client: { eid: 'me_client', user_agent: 'probe', ip: '', actor: 'me' },
    },
    tgt: {
      entity: { eid: 'tgt', num: 2, prefix: 'T' },
      task: { eid: 'tgt' },
      filed: { eid: 'tgt', priority: 1 },
    },
    // my subscription on tgt
    sub_mine: {
      entity: { eid: 'sub_mine', num: 3 },
      subscription: {
        eid: 'sub_mine',
        actor: 'me',
        target: 'tgt',
        mode: 'mute',
      },
    },
    // another actor's subscription on the same target — must not match
    sub_other: {
      entity: { eid: 'sub_other', num: 4 },
      subscription: {
        eid: 'sub_other',
        actor: 'you',
        target: 'tgt',
        mode: 'watch',
      },
    },
  }
  assertEquals(myMode('tgt'), 'mute')
  assertEquals(myMode('absent'), undefined)
  // a quarantined subscription is invisible, exactly as rows() had it
  cache.value = {
    ...cache.value,
    sub_mine: { ...cache.value.sub_mine, quarantined: { eid: 'sub_mine' } },
  }
  assertEquals(myMode('tgt'), undefined)
  config.client = undefined
})

test('relationship indices wake only their affected targets', () => {
  cache.value = {
    index_target: {
      entity: { eid: 'index_target', num: 1, prefix: 'T' },
      task: { eid: 'index_target' },
      filed: { eid: 'index_target', priority: 1 },
    },
    index_other: {
      entity: { eid: 'index_other', num: 2 },
      doc: { eid: 'index_other', title: 'other', body: '' },
    },
    index_session: {
      entity: { eid: 'index_session', num: 3, prefix: 'S' },
      session: { eid: 'index_session', id: 'session' },
    },
  }
  deps.value = []
  let runs = { comments: 0, links: 0, parents: 0, job: 0, boards: 0 }
  let stops = [
    effect(() => {
      commentsOn('index_target')
      commentCount('index_target').value
      runs.comments++
    }),
    effect(() => {
      backlinks('index_target')
      runs.links++
    }),
    effect(() => {
      parents('index_target')
      runs.parents++
    }),
    effect(() => {
      jobOf(ent('index_session'))
      runs.job++
    }),
    effect(() => {
      boardsOver('index_target')
      runs.boards++
    }),
  ]
  try {
    applyLocal([{
      eid: 'index_other',
      name: 'doc',
      comp: { title: 'changed' },
    }])
    assertEquals(runs, {
      comments: 1,
      links: 1,
      parents: 1,
      job: 1,
      boards: 1,
    })

    applyLocal([
      {
        eid: 'index_comment',
        name: 'comment',
        comp: { target: 'index_target' },
      },
      { eid: 'index_other', name: 'task', comp: {} },
      { eid: 'index_other', name: 'filed', comp: { assignee: 'index_target' } },
      ...link('index_parent', 'reads', 'index_target'),
      {
        eid: 'index_target',
        name: 'claim',
        comp: { session: 'index_session' },
      },
      {
        eid: 'index_board',
        name: 'board',
        comp: { query: '.filed.project=index_target' },
      },
    ])
    assertEquals(runs, {
      comments: 2,
      links: 2,
      parents: 2,
      job: 2,
      boards: 2,
    })
  } finally {
    for (let stop of stops) stop()
  }
})

// byWarmth: the .order=hot board sort — a well-recalled old thing
// outranks a merely new one, and the unrecalled fade on their own.
test('byWarmth: recalled-often beats merely-new beats faded', () => {
  let NOW = Date.parse('2026-07-20T12:00:00Z')
  let iso = (d: number) => new Date(NOW - d * 86_400_000).toISOString()
  let old = {
    num: 1,
    created: { at: iso(5) },
    recall: { eid: 'o', count: 40, first_at: iso(60), last_at: iso(0.2) },
  } as unknown as Ent
  let fresh = { num: 2, created: { at: iso(0.5) } } as unknown as Ent
  let faded = { num: 3, created: { at: iso(6) } } as unknown as Ent
  assertEquals(
    [faded, fresh, old].sort(byWarmth(NOW)).map((e) => e.num),
    [1, 2, 3],
  )
})

// The alarm is decoupled from deps (D-17094): gated() burns red ONLY on the
// `blocked` facet — an external stuck. Open `requires` edges are normal work,
// so they never redden the Dot; they surface as the calm openDeps() count.
test('gated: red keys on the blocked facet, never an open requires', () => {
  let mk = (status: string, extra = {}) => ({
    entity: { eid: `x`, num: 0, created_at: '' },
    task: { eid: 'x' },
    filed: { eid: 'x', priority: 1 },
    ...mark(status, 'x'),
    ...extra,
  })
  // An open requires child: calm, not red — one open dep, no alarm.
  cache.value = { parent: mk('open'), blocker: mk('open') }
  deps.value = [{ parent: 'parent', type: 'requires', child: 'blocker' }]
  assertEquals(gated(ent('parent')), false)
  assertEquals(openDeps(ent('parent')), 1)

  // The blocked facet IS the alarm — independent of any edge.
  cache.value = {
    parent: mk('open', { blocked: { eid: 'parent', on: "Jeff's call" } }),
    blocker: mk('done'),
  }
  assertEquals(gated(ent('parent')), true)

  // A settled child stops counting as an open dep; still no alarm.
  cache.value = { parent: mk('open'), blocker: mk('cancelled') }
  assertEquals(gated(ent('parent')), false)
  assertEquals(openDeps(ent('parent')), 0)
})

// ent(): edges partition into refs (non-contains, {type, child}) and kids
// (contains, resolved). Open refs lead without disturbing the order inside
// either half; kids preserve their graph order.
test('ent: refs put open work before settled work', () => {
  let sp = (eid: string, status = 'open') => ({
    entity: { eid, num: 0, created_at: '' },
    task: { eid },
    filed: { eid, priority: 1, domain: null },
    ...mark(status, eid),
  })
  cache.value = {
    p: sp('p'),
    a: sp('a', 'done'),
    b: sp('b'),
    c: sp('c'),
    d: sp('d', 'cancelled'),
    e: sp('e'),
    n: { entity: { eid: 'n', num: 0 }, doc: { eid: 'n', title: '', body: '' } },
  }
  deps.value = [
    { parent: 'p', type: 'contains', child: 'b' },
    { parent: 'p', type: 'requires', child: 'a' },
    { parent: 'p', type: 'contains', child: 'c' },
    { parent: 'p', type: 'reads', child: 'n' },
    { parent: 'p', type: 'requires', child: 'd' },
    { parent: 'p', type: 'about', child: 'e' },
    { parent: 'other', type: 'requires', child: 'a' },
  ]
  let e = ent('p')
  assertEquals(e.refs, [
    { type: 'reads', child: 'n' },
    { type: 'about', child: 'e' },
    { type: 'requires', child: 'a' },
    { type: 'requires', child: 'd' },
  ])
  assertEquals(e.kids.map((k) => k.eid), ['b', 'c'])
})

// Camera motion and card stacking have narrow live signals; publishing the
// graph cache too would recompute every entity and board mounted around them.
test('camera motion and card stacking stay off the graph signal', () => {
  cache.value = {
    board: {
      entity: { eid: 'board', num: 1, prefix: 'B' },
      board: { eid: 'board', query: '.task.status=open' },
    },
    task: {
      entity: { eid: 'task', num: 2, prefix: 'T' },
      task: { eid: 'task' },
      filed: { eid: 'task', priority: 1 },
    },
    cam: {
      entity: { eid: 'cam', num: 3 },
      camera: {
        eid: 'cam',
        client: 'client',
        canvas: 'canvas',
        x: 0,
        y: 0,
        zoom: 1,
        w: 800,
        h: 600,
      },
    },
    card: {
      entity: { eid: 'card', num: 4 },
      card: { eid: 'card', target: 'task', view: 'Full' },
      pin: {
        eid: 'card',
        canvas: 'canvas',
        x: 0,
        y: 0,
        w: 0,
        h: 0,
        z: 1,
      },
    },
  }
  deps.value = []
  let runs = { ent: 0, pin: 0, board: 0, pins: 0 }
  let stops = [
    effect(() => {
      ent('task')
      runs.ent++
    }),
    effect(() => {
      ent('card')
      runs.pin++
    }),
    effect(() => {
      boardTasks(ent('board'))
      runs.board++
    }),
    effect(() => {
      pinned('canvas')
      runs.pins++
    }),
  ]
  try {
    applyLocal([{ eid: 'cam', name: 'camera', comp: { x: 10 } }])
    assertEquals(runs, { ent: 1, pin: 1, board: 1, pins: 1 })
    assertEquals(cache.value.cam.camera!.x, 10)
    applyLocal([
      { eid: 'cam', name: 'camera', comp: { x: 10 } },
      { eid: 'cam', name: 'updated', comp: { at: 'now' } },
    ])
    assertEquals(runs, { ent: 1, pin: 1, board: 1, pins: 1 })
    assertEquals(cache.value.cam.updated!.at, 'now')

    applyLocal([{ eid: 'card', name: 'pin', comp: { z: 2 } }])
    assertEquals(runs, { ent: 1, pin: 2, board: 1, pins: 1 })
    assertEquals(cache.value.card.pin!.z, 2)
    applyLocal([
      { eid: 'card', name: 'pin', comp: { z: 3 } },
      { eid: 'card', name: 'updated', comp: { at: 'later' } },
    ])
    assertEquals(runs, { ent: 1, pin: 3, board: 1, pins: 1 })
    assertEquals(cache.value.card.updated!.at, 'later')

    applyLocal([{ eid: 'task', name: 'task', comp: {} }, {
      eid: 'task',
      name: 'filed',
      comp: { priority: 2 },
    }])
    assertEquals(runs, { ent: 2, pin: 3, board: 2, pins: 1 })

    applyLocal([{ eid: 'card', name: 'pin', comp: { x: 10 } }])
    assertEquals(runs, { ent: 2, pin: 4, board: 2, pins: 2 })
  } finally {
    for (let stop of stops) stop()
  }
})

// applyLocal returns the keys it touched, the map the IDB persist tail
// writes (T-6823). A component merge/delete touches its eid; an edge write
// names its sentence AND the edge entity that says it; an entity death touches
// the eid AND every edge it swept from deps — the cascade the shadow must drop
// too.
test('applyLocal: reports touched eids and edges', () => {
  let sp = (eid: string) => ({
    entity: { eid, num: 0 },
    task: { eid },
    filed: { eid, priority: 1, domain: null },
  })
  cache.value = { a: sp('a'), b: sp('b') }
  deps.value = []
  // a component merge and a component delete each touch their eid
  let t1 = applyLocal([
    { eid: 'a', name: 'task', comp: {} },
    { eid: 'a', name: 'filed', comp: { priority: 2 } },
    { eid: 'b', name: 'task', comp: null },
  ])
  assertEquals(t1.eids.toSorted(), ['a', 'b'])
  assertEquals(t1.edges, [])
  // an edge add names its whole triple, on the entity that says it
  let said = edgeEid('a', 'requires', 'b')
  let t2 = applyLocal(link('a', 'requires', 'b'))
  assertEquals(t2.eids, [said])
  assertEquals(t2.edges, [{ parent: 'a', type: 'requires', child: 'b' }])
  assertEquals(deps.value.length, 1)
})

test('applyLocal: an idempotent replay preserves cache identity', () => {
  cache.value = {
    a: {
      entity: { eid: 'a', num: 1, prefix: 'T' },
      task: { eid: 'a' },
      filed: { eid: 'a', priority: 1 },
    },
  }
  let before = cache.value
  let touched = applyLocal([
    { eid: 'a', name: 'task', comp: {} },
  ])
  assertStrictEquals(cache.value, before)
  assertEquals(touched.eids, ['a'])
})

test('applyLocal: an idempotent entity death preserves cache identity', () => {
  cache.value = {}
  deps.value = []
  let before = cache.value
  let touched = applyLocal([{ eid: 'gone', name: 'entity', comp: null }])
  assertStrictEquals(cache.value, before)
  assertEquals(touched.eids, ['gone'])
})

test('an empty sieve does not subscribe to the graph', () => {
  cache.value = {
    a: {
      entity: { eid: 'a', num: 1 },
      doc: { eid: 'a', title: 'a', body: '' },
    },
  }
  let runs = 0
  let stop = effect(() => {
    sieve('')('a')
    runs++
  })
  try {
    applyLocal([{ eid: 'a', name: 'doc', comp: { title: 'changed' } }])
    assertEquals(runs, 1)
  } finally {
    stop()
  }
})

test('applyLocal: narrow signals wake only touched graph slices', () => {
  let spine = (eid: string, num: number) => ({
    entity: { eid, num },
    doc: { eid, title: eid, body: '' },
  })
  cache.value = {
    narrow_a: spine('narrow_a', 1),
    narrow_b: spine('narrow_b', 2),
  }
  deps.value = []
  let runs = { a: 0, b: 0, pa: 0, pb: 0 }
  let stops = [
    effect(() => {
      row('narrow_a').value
      runs.a++
    }),
    effect(() => {
      row('narrow_b').value
      runs.b++
    }),
    effect(() => {
      relations('narrow_a').value
      runs.pa++
    }),
    effect(() => {
      relations('narrow_b').value
      runs.pb++
    }),
  ]
  try {
    applyLocal([{
      eid: 'narrow_a',
      name: 'doc',
      comp: { title: 'changed' },
    }])
    assertEquals(runs, { a: 2, b: 1, pa: 1, pb: 1 })

    applyLocal([...link('narrow_a', 'reads', 'narrow_b')])
    assertEquals(runs, { a: 2, b: 1, pa: 2, pb: 1 })

    applyLocal([{
      eid: 'narrow_b',
      name: 'entity',
      comp: null,
    }])
    assertEquals(runs, { a: 2, b: 2, pa: 3, pb: 1 })
    assertEquals(row('narrow_b').value, undefined)
    assertEquals(relations('narrow_a').value, [])
  } finally {
    for (let stop of stops) stop()
  }
})

test('narrow signals follow births, subscription eviction, and census', () => {
  cache.value = {
    narrow_keep: {
      entity: { eid: 'narrow_keep', num: 1 },
      doc: { eid: 'narrow_keep', title: 'keep', body: '' },
    },
  }
  deps.value = []
  applyLocal([{
    eid: 'narrow_drop',
    name: 'entity',
    comp: { eid: 'narrow_drop', num: 2 },
  }])
  assertEquals(census.value.toSorted(), ['narrow_drop', 'narrow_keep'])

  let live = row('narrow_drop')
  landSub({
    sub: 'narrow-signals',
    replace: true,
    changes: [{
      eid: 'narrow_drop',
      name: 'doc',
      comp: { title: 'drop' },
    }],
  })
  landSub({ sub: 'narrow-signals', changes: [], drop: ['narrow_drop'] })
  assertEquals(live.value, undefined)
  assertEquals(census.value, ['narrow_keep'])
})

test('board membership sleeps through an unrelated row patch', () => {
  cache.value = {
    board_narrow: {
      entity: { eid: 'board_narrow', num: 1, prefix: 'B' },
      board: { eid: 'board_narrow', query: '.task.status=open' },
    },
    task_narrow: {
      entity: { eid: 'task_narrow', num: 2, prefix: 'T' },
      task: { eid: 'task_narrow' },
      filed: { eid: 'task_narrow', priority: 1 },
    },
    doc_narrow: {
      entity: { eid: 'doc_narrow', num: 3 },
      doc: { eid: 'doc_narrow', title: 'note', body: '' },
    },
  }
  deps.value = []
  let runs = 0
  let stop = effect(() => {
    boardTasks(ent('board_narrow'))
    runs++
  })
  try {
    applyLocal([{
      eid: 'doc_narrow',
      name: 'doc',
      comp: { title: 'changed' },
    }])
    assertEquals(runs, 1)

    applyLocal([{ eid: 'task_narrow', name: 'task', comp: {} }, {
      eid: 'task_narrow',
      name: 'filed',
      comp: { priority: 2 },
    }])
    assertEquals(runs, 2)
  } finally {
    stop()
  }
})

test('a hot board sleeps through card births and deaths', () => {
  cache.value = {
    board_hot: {
      entity: { eid: 'board_hot', num: 1, prefix: 'B' },
      board: { eid: 'board_hot', query: '.task.status=open&.order=hot' },
    },
    task_hot: {
      entity: { eid: 'task_hot', num: 2, prefix: 'T' },
      task: { eid: 'task_hot' },
      filed: { eid: 'task_hot', priority: 1 },
    },
  }
  deps.value = []
  let runs = 0
  let stop = effect(() => {
    boardTasks(ent('board_hot'))
    runs++
  })
  try {
    applyLocal([
      { eid: 'card_hot', name: 'entity', comp: { eid: 'card_hot', num: 3 } },
      {
        eid: 'card_hot',
        name: 'card',
        comp: { target: 'task_hot', view: 'Full' },
      },
    ])
    assertEquals(runs, 1)

    applyLocal([{ eid: 'card_hot', name: 'entity', comp: null }])
    assertEquals(runs, 1)

    applyLocal([{ eid: 'task_hot', name: 'task', comp: {} }, {
      eid: 'task_hot',
      name: 'filed',
      comp: { priority: 2 },
    }])
    assertEquals(runs, 2)
  } finally {
    stop()
  }
})

test('applyLocal: a camera birth still publishes the cache', () => {
  cache.value = {}
  let before = cache.value
  applyLocal([{
    eid: 'cam',
    name: 'camera',
    comp: { client: 'client', canvas: 'canvas' },
  }])
  assertNotStrictEquals(cache.value, before)
})

// The cascade: deleting an entity reports the eid plus every edge that
// touched it — as parent OR child — so persist() deletes the same rows the
// signal filtered out (else a hydrate re-reads ghost edges).
test('applyLocal: entity death sweeps its edges into the report', () => {
  let sp = (eid: string) => ({ entity: { eid, num: 0 } })
  cache.value = { p: sp('p'), a: sp('a'), b: sp('b') }
  deps.value = [
    { parent: 'p', type: 'contains', child: 'a' }, // a as child of dead p
    { parent: 'b', type: 'requires', child: 'p' }, // p as child, b survives
    { parent: 'a', type: 'requires', child: 'b' }, // untouched by p's death
  ]
  let t = applyLocal([{ eid: 'p', name: 'entity', comp: null }])
  assertEquals(t.eids, ['p'])
  assertEquals(t.edges.toSorted((x, y) => (x.parent < y.parent ? -1 : 1)), [
    { parent: 'b', type: 'requires', child: 'p' },
    { parent: 'p', type: 'contains', child: 'a' },
  ])
  // the signal kept only the edge that never touched p
  assertEquals(deps.value, [{ parent: 'a', type: 'requires', child: 'b' }])
  assertEquals(cache.value.p, undefined)
})

// The WS one-channel boot closes the live-vs-catch-up reorder (T-6829): the
// server sends the catch-up BEFORE joining the socket to the broadcast, so a
// live frame always ARRIVES after it. The client just applies frames in
// arrival order — the socket handler is applyLocal(catchup) then applyLocal
// (live) — and a shared column ends at the newer (live) value. No buffer.
test('catch-up then live batch apply in arrival order', () => {
  cache.value = {
    x: {
      entity: { eid: 'x', num: 1, prefix: 'T' },
      task: { eid: 'x' },
      filed: { eid: 'x', priority: 1, domain: null },
    },
  }
  deps.value = []
  // the catch-up frame (older) arrives first over the one channel
  applyLocal([{ eid: 'x', name: 'task', comp: {} }, {
    eid: 'x',
    name: 'filed',
    comp: { priority: 2 },
  }])
  assertEquals(cache.value.x.filed?.priority ?? 0, 2)
  // then the live frame (newer) — same column, and it wins because it lands
  // after the catch-up the server already sent
  applyLocal([{ eid: 'x', name: 'task', comp: {} }, {
    eid: 'x',
    name: 'filed',
    comp: { priority: 3 },
  }])
  assertEquals(cache.value.x.filed?.priority ?? 0, 3)
})

// boardAll: the board's List face — the query over the WHOLE graph.
// Kind-agnostic matching, chrome and comments and the board itself out.
test('boardAll: whole-graph match, chrome/comments/self excluded', () => {
  let spine = (eid: string, num: number) => ({ eid, num, created_at: '' })
  cache.value = {
    board: {
      entity: spine('board', 1),
      doc: { eid: 'board', title: 'Front page', body: '' },
      board: { eid: 'board', query: '.order=hot' },
    },
    task: {
      entity: spine('task', 2),
      doc: { eid: 'task', title: 'a task', body: '' },
      task: { eid: 'task' },
      filed: { eid: 'task', priority: 1 },
    },
    sesh: {
      entity: spine('sesh', 3),
      doc: { eid: 'sesh', title: 'a brief', body: '' },
      session: { eid: 'sesh', id: 's' },
    },
    mem: {
      entity: spine('mem', 4),
      doc: { eid: 'mem', title: 'a fact', body: '' },
      memory: { eid: 'mem', scope: null },
    },
    cam: {
      entity: spine('cam', 5),
      camera: {
        eid: 'cam',
        client: 'x',
        canvas: 'y',
        x: 0,
        y: 0,
        zoom: 1,
        w: 0,
        h: 0,
      },
    },
    note: {
      entity: spine('note', 6),
      doc: { eid: 'note', title: 'aimed words', body: '' },
      comment: { eid: 'note', target: 'task' },
    },
    card: {
      entity: spine('card', 7),
      card: { eid: 'card', target: 'task', view: 'Full' },
    },
    fold: {
      entity: spine('fold', 8),
      fold: {
        eid: 'fold',
        client: 'client',
        board: 'board',
        statuses: 'done',
      },
    },
    shelf: {
      entity: spine('shelf', 9),
      canvas: { eid: 'shelf' },
      shelf: { eid: 'shelf', client: 'client' },
    },
    client: {
      entity: spine('client', 10),
      client: { eid: 'client', user_agent: 'probe', ip: '' },
    },
  }
  deps.value = []
  let board = ent('board')
  assertEquals(
    boardAll(board).map((e) => e.eid).toSorted(),
    ['mem', 'sesh', 'task'], // every kind rides; chrome, comment, self do not
  )
  assertEquals(
    boardPost(board, false, Object.keys(cache.value)).toSorted(),
    ['mem', 'sesh', 'task'],
  )
  assertEquals(boardPost(board, true, Object.keys(cache.value)), ['task'])
  // preds still screen: a task-shaped query matches only tasks
  cache.value.board.board!.query = '.task.status=open'
  assertEquals(boardAll(ent('board')).map((e) => e.eid), ['task'])
})

// pinned: a pin comp cast from another client carries no eid — the cache
// key is the identity, and a Pinned without one aims every raise/drag
// write at eid undefined (T-7437).
test('pinned: the cache key is the eid, a cast comp carries none', () => {
  cache.value = {
    c1: {
      entity: { eid: 'c1', num: 1 },
      card: { eid: 'c1', target: 'w1', view: 'Web' },
      // exactly what /ws delivers for an MCP card_open: no eid inside
      pin: { canvas: 'cv', x: 0, y: 0, w: 0, h: 0, z: 1 },
    } as unknown as (typeof cache)['value'][string],
  }
  assertEquals(pinned('cv').map((p) => p.eid), ['c1'])
})

// topZ: a nullish canvas must match nothing — the old `?.` filter let
// every PINLESS row through (undefined == null) and crashed on .z.
test('topZ: pinless rows never ride, whatever the canvas', () => {
  cache.value = {
    t1: {
      entity: { eid: 't1', num: 1, prefix: 'T' },
      task: { eid: 't1' },
      filed: { eid: 't1', priority: 1, domain: null },
    },
    c1: {
      entity: { eid: 'c1', num: 2 },
      card: { eid: 'c1', target: 't1', view: 'Full' },
      pin: { eid: 'c1', canvas: 'cv', x: 0, y: 0, w: 0, h: 0, z: 3 },
    },
  }
  assertEquals(topZ('cv'), 3)
  assertEquals(topZ(undefined as unknown as string), 0)
})

test('pinned sleeps through an unrelated row patch', () => {
  cache.value = {
    pin_narrow: {
      entity: { eid: 'pin_narrow', num: 1 },
      card: { eid: 'pin_narrow', target: 'target', view: 'Full' },
      pin: {
        eid: 'pin_narrow',
        canvas: 'canvas_narrow',
        x: 0,
        y: 0,
        w: 0,
        h: 0,
        z: 1,
      },
    },
    target: {
      entity: { eid: 'target', num: 2 },
      doc: { eid: 'target', title: 'target', body: '' },
    },
  }
  let runs = 0
  let stop = effect(() => {
    pinned('canvas_narrow')
    runs++
  })
  try {
    applyLocal([{
      eid: 'target',
      name: 'doc',
      comp: { title: 'changed' },
    }])
    assertEquals(runs, 1)

    applyLocal([{ eid: 'pin_narrow', name: 'pin', comp: { x: 10 } }])
    assertEquals(runs, 2)
  } finally {
    stop()
  }
})

// T-17126: the self-verifying preds→query serializer that decides whether a
// queryEids call can open a server subscription. It must round-trip the shapes
// queryEids actually builds (has/eq/contains/refs) and REFUSE anything else, so a
// shape the grammar can't spell exactly falls back to the local resolver instead
// of putting a divergent query on the wire. Each shape is a case of its own.
{
  let E = 'abcdef10-0000-4000-8000-000000000001'
  let F = 'abcdef10-0000-4000-8000-000000000002'
  let seeded = () => {
    cache.value = {
      [E]: { entity: { eid: E, num: 51 } },
      [F]: { entity: { eid: F, num: 52 } },
    }
    resetSignals()
  }
  // These are live.ts's own builders, verbatim: a pred built by hand carries no
  // `tag` (the binder stamps that, and it is no part of what a query selects),
  // and the round-trip must still spell each one.
  let eq = (comp: string, prop: string, value: string) => ({
    comp,
    prop,
    op: '',
    value,
  })
  let has = (comp: string) => ({ comp, prop: '', op: EXISTS, value: '' })
  let contains = (comp: string, prop: string, value: string) => ({
    comp,
    prop,
    op: '~',
    value,
  })
  let refsTo = (value: string) => ({
    comp: '',
    prop: '',
    op: '',
    value,
    refs: true,
  })
  let project = (fields: { comp: string; prop: string; wake: boolean }[]) => ({
    comp: '',
    prop: '',
    op: PROJECT,
    value: '',
    fields,
  })
  let spells = (
    preds: () => Parameters<typeof predsToQuery>[0],
    line: string | undefined,
  ) =>
    test(`predsToQuery spells ${line ?? 'no line for an empty query'}`, () => {
      // An entity a query names is in the cache, as queryEids finds it.
      if (line?.includes(E)) seeded()
      assertEquals(predsToQuery(preds()), line)
    })
  spells(() => [has('project')], '.project')
  spells(() => [eq('comment', 'target', E)], `.comment.target=${E}`)
  spells(() => [contains('board', 'query', E)], `.board.query~=${E}`)
  spells(() => [refsTo(E)], `.refs=${E}`)
  spells(() => parseQuery('"widget alpha" .task'), '"widget alpha"&.task')
  spells(
    () => [eq('fold', 'client', E), eq('fold', 'board', F)],
    `.fold.client=${E}&.fold.board=${F}`,
  )
  // A PROJECTION rides the wire now (D-22567 §3): the eids-only form, and named
  // columns with `~` back on the volatile ones — so the server answers only
  // those columns and the sub's identity includes which.
  spells(() => [project([])], '.fields=entity.eid')
  spells(
    () => [
      eq('pin', 'canvas', E),
      project([
        { comp: 'pin', prop: 'x', wake: true },
        { comp: 'pin', prop: 'z', wake: false },
      ]),
    ],
    `.pin.canvas=${E}&.fields=pin.x,pin.z~`,
  )
  // A column through references spells back whole: the row carries the
  // reference, the far column rides as a peer.
  for (
    let line of [
      'widget',
      'wid*',
      '.comment&.fields=comment.target.doc.title,doc.title~',
    ]
  ) spells(() => parseQuery(line), line)
  spells(() => [], undefined)
  for (
    let line of ['.doc.title="a,b"', '.doc.title="a..b"', '.doc.title="a,b",a']
  ) {
    test(`predsToQuery spells ${line} as the same query`, () => {
      assertEquals(
        parseQuery(predsToQuery(parseQuery(line))!),
        parseQuery(line),
      )
    })
  }
}

// The canvas asks for its pins with a query it BUILDS (live.ts pinsOn), where a
// board asks with one it parsed. bindClause stamps a `tag` on a parsed pred and
// on no hand-built one, so an identity that counted the tag made those two
// different queries: the hand-built shape could not be spelled back, and the
// read door refused the canvas its pins on every render. One query, one set.
test('a hand-built query and its parsed spelling are one server set', () => {
  let prior = config.host
  let C = 'cccc0000-0000-4000-8000-000000000001'
  let hand = [
    { comp: 'pin', prop: 'canvas', op: '', value: C },
    { comp: 'card', prop: '', op: EXISTS, value: '' },
    {
      comp: '',
      prop: '',
      op: PROJECT,
      value: '',
      fields: [
        { comp: 'pin', prop: 'x', wake: true },
        { comp: 'pin', prop: 'z', wake: false },
        { comp: 'card', prop: 'target', wake: true },
      ],
    },
  ]
  let line = `.pin.canvas=${C}&.card&.fields=pin.x,pin.z~,card.target`
  config.host = 'browser.test'
  try {
    cache.value = {}
    resetSignals()
    let read = querySubscription(hand)
    assertEquals(read?.sub.startsWith('q:'), true)
    assertEquals(read?.state.status, 'loading')
    // Its parsed twin — tags and all — is the SAME subscription.
    assertEquals(
      querySubscription(resolveRefs(parseQuery(line), findEid))?.sub,
      read?.sub,
    )
    // And the call site that threw answers instead.
    assertEquals(pinned(C), [])
    dropQuery(hand)
  } finally {
    config.host = prior
  }
})

// A shape the dotted grammar cannot spell back — an OR group, which rides the
// wire only as its authored source — has no sub of its own to open. That is a
// cache MISS, not an error: the read answers from the rows this tab holds and
// reports itself unready, so a view tells loading from absent and the rows
// landing later resolve it. Jeff, 2026-09-16, verbatim: "why would a cache be
// throwing if it can't resolve a value? isn't it typical for a cache to not
// resolve a value? how would the caller know not to seek the cache for certain
// queries?"
test('an unspellable query is a miss, and resolves when its rows land', () => {
  let prior = config.host
  let T = 'eeee0000-0000-4000-8000-000000000001'
  let preds = resolveRefs(parseQuery('.task|.board'), findEid)
  config.host = 'browser.test'
  try {
    cache.value = {}
    resetSignals()
    assertEquals(predsToQuery(preds), undefined)
    let ids = queryEids(preds)
    assertEquals(ids.value, [])
    // Unready — never the server's own "nothing matches".
    assertEquals(querySubscription(preds)?.state.status, 'loading')
    applyLocal([
      { eid: T, name: 'entity', comp: { eid: T, num: 1 } },
      { eid: T, name: 'task', comp: {} },
    ])
    assertEquals(ids.value, [T])
  } finally {
    config.host = prior
    cache.value = {}
    resetSignals()
  }
})

// T-17126: with the flag on, a held membership query is backed by a SERVER
// subscription — its signal is primed from the local cache, then the server's
// frames (landSub) drive it. This walks the four transitions the flip relies on
// (replace / add / drop) and asserts the per-sub signal tracks membership, the
// same landSub path boards ride. A stub WebSocket keeps `holdQuery`'s sub-open
// from dialing a real socket; the test drives landSub directly.
test('serverQuery: a held membership query tracks its subscription', () => {
  let RealWS = (globalThis as { WebSocket: unknown }).WebSocket
  ;(globalThis as { WebSocket: unknown }).WebSocket = class {
    readyState = 0
    onopen: unknown = null
    onmessage: unknown = null
    onclose: unknown = null
    send() {}
    addEventListener() {}
    close() {}
  }
  let P1 = 'aaaa0000-0000-4000-8000-000000000001'
  let P2 = 'aaaa0000-0000-4000-8000-000000000002'
  let P3 = 'aaaa0000-0000-4000-8000-000000000003'
  let proj = (eid: string, num: number) => [
    { eid, name: 'entity', comp: { eid, num } },
    { eid, name: 'project', comp: { color: '#111' } },
  ]
  try {
    cache.value = {
      [P1]: { entity: { eid: P1, num: 1, prefix: 'P' }, project: { eid: P1 } },
    }
    let preds = resolveRefs(parseQuery('.project'), findEid)
    let sub = `q:${JSON.stringify(preds)}`
    let sig = holdQuery(preds)
    // Primed synchronously from the in-memory cache (one project) — no flash.
    assertEquals(sig.value, [P1])
    // The server's initial set REPLACES the prime with the authoritative answer.
    landSub({
      sub,
      replace: true,
      shadow: true,
      changes: [...proj(P1, 1), ...proj(P2, 2)],
    })
    assertEquals(new Set(sig.value), new Set([P1, P2]))
    // A fresh match ADDS.
    landSub({ sub, shadow: true, changes: proj(P3, 3) })
    assertEquals(new Set(sig.value), new Set([P1, P2, P3]))
    // A lost match DROPS (left this query, still exists).
    landSub({ sub, shadow: true, changes: [], drop: [P3] })
    assertEquals(new Set(sig.value), new Set([P1, P2]))
    // A death forwards an entity-null and leaves the set.
    landSub({
      sub,
      shadow: true,
      changes: [{ eid: P2, name: 'entity', comp: null }],
    })
    assertEquals(sig.value, [P1])
    dropQuery(preds)
  } finally {
    ;(globalThis as { WebSocket: unknown }).WebSocket = RealWS
  }
})

test('loaded: a row no projected sub holds is full', () => {
  // The working-set seed and want() both land whole rows that belong to no sub;
  // saying "unloaded" for those would send every reader chasing a heal.
  let S = 'dddd0000-0000-4000-8000-000000000002'
  cache.value = { [S]: { entity: { eid: S, num: 10 } } }
  resetSignals()
  assertEquals(loaded(S, 'session', 'final_text'), true)
})

// T-21283: a per-rendered-row reverse-lookup (commentCount on every tile) must
// NEVER open a per-entity server sub — that scales with rows on screen and
// floods the socket (1363 subs measured). ONE shared aggregate sub serves every
// tile, opened once at boot beside the socket — so a READ, any target, opens
// nothing at all (T-33921: it used to open on first read, from inside the
// computed, which dialled the wire from a render).
test('commentCount shares one aggregate sub across targets (T-21283)', () => {
  let probe =
    (globalThis as unknown as { __probe: { subN: () => number } }).__probe
  let X = 'cccc0000-0000-4000-8000-000000000001'
  let Y = 'cccc0000-0000-4000-8000-000000000002'
  cache.value = {
    [X]: { entity: { eid: X, num: 1 }, canvas: { eid: X } },
    c1: {
      entity: { eid: 'c1', num: 2, prefix: 'C' },
      comment: { eid: 'c1', target: X },
    },
    c2: {
      entity: { eid: 'c2', num: 3, prefix: 'C' },
      comment: { eid: 'c2', target: X },
    },
  }
  // Count every frame that leaves while the tallies are read: NOTHING may.
  let sent = 0
  let restore = useRoute(() => sent++)
  let n0 = probe.subN()
  try {
    assertEquals(commentCount(X).value, 2)
    assertEquals(commentCount(Y).value, 0)
    assertEquals(sent, 0)
    assertEquals(probe.subN(), n0)
    // A defining presence query DOES open its (bounded) server sub.
    let preds = resolveRefs(parseQuery('.canvas'), findEid)
    holdQuery(preds)
    assertEquals(probe.subN(), n0 + 1)
    dropQuery(preds)
  } finally {
    useRoute(restore)
  }
})

// T-21489: the open card's reverse lists — comments-of X, refs-to X — are HELD
// eid-keyed server subs: opened once per open entity (the hook's mount), reused
// by the plain doors and by later holders, and torn down with the LAST drop, so
// cards accumulate no subs as they open and close.
test('reverse subs: held per open card, torn down on close (T-21489)', () => {
  let RealWS = (globalThis as { WebSocket: unknown }).WebSocket
  ;(globalThis as { WebSocket: unknown }).WebSocket = class {
    readyState = 0
    onopen: unknown = null
    onmessage: unknown = null
    onclose: unknown = null
    send() {}
    addEventListener() {}
    close() {}
  }
  let probe =
    (globalThis as unknown as { __probe: { subN: () => number } }).__probe
  let X = 'dddd0000-0000-4000-8000-000000000001'
  try {
    cache.value = {
      [X]: { entity: { eid: X, num: 1 }, canvas: { eid: X } },
      c1: {
        entity: { eid: 'c1', num: 2, prefix: 'C' },
        comment: { eid: 'c1', target: X },
      },
      k1: { entity: { eid: 'k1', num: 3 }, claim: { eid: 'k1', session: X } },
    }
    let comments = resolveRefs(parseQuery(`.comment.target=${X}`), findEid)
    let refs = resolveRefs(parseQuery(`.refs=${X}`), findEid)
    let n0 = probe.subN()
    // The card opens: one sub per reverse list, primed from the local cache.
    let thread = holdQuery(comments)
    let pointers = holdQuery(refs)
    assertEquals(probe.subN(), n0 + 2)
    assertEquals(thread.value, ['c1'])
    // The reverse-union sees every pointer: the claim AND the comment.
    assertEquals(new Set(pointers.value), new Set(['c1', 'k1']))
    // The plain doors REUSE the held sets — no third sub, same answers.
    assertEquals(commentsOn(X).map((c) => c.eid), ['c1'])
    assertEquals(
      new Set(backlinks(X).map((b) => `${b.from} ${b.via}`)),
      new Set(['c1 comment.target', 'k1 claim.session']),
    )
    assertEquals(probe.subN(), n0 + 2)
    // A second view of the same card shares; its release keeps the sub.
    holdQuery(comments)
    dropQuery(comments)
    assertEquals(probe.subN(), n0 + 2)
    // The card closes: the last drops tear both down — nothing accumulates.
    dropQuery(comments)
    dropQuery(refs)
    assertEquals(probe.subN(), n0)
  } finally {
    ;(globalThis as { WebSocket: unknown }).WebSocket = RealWS
  }
})

test('server query projections index member wakes and preserve server membership', async () => {
  let priorHost = config.host
  let canvas = crypto.randomUUID()
  let a = crypto.randomUUID(),
    b = crypto.randomUUID(),
    outside = crypto.randomUUID()
  let preds = resolveRefs(
    parseQuery(`.pin.canvas=${canvas}&.fields=pin.x,pin.z~`),
    findEid,
  )
  config.host = 'browser.test'
  cache.value = {}
  resetSignals()
  let remote = host()
  let ids = holdQuery(preds)
  let pin = (eid: string, x: number, z: number): Change[] => [
    { eid, name: 'pin', comp: { canvas, x, z } },
  ]
  let stop = () => {}
  try {
    await tick()
    let wire = remote.asked().find((q) =>
      q.subscribe.includes(`.pin.canvas=${canvas}`)
    )!
    let bundles = (eids: string[]) =>
      eids.map((eid, i) => ({
        entity: { eid },
        pin: { canvas, x: i, z: 0 },
      }))
    // Enough members and unrelated changes to represent a batched landing;
    // the regression checks work shape, not machine-dependent elapsed time.
    let members = [
      b,
      a,
      ...Array.from({ length: 254 }, () => crypto.randomUUID()),
    ]
    await remote.say({ id: wire.id, reset: true, bundles: bundles(members) })
    assertEquals(ids.peek(), members)
    Object.defineProperty(ids.peek(), 'includes', {
      value: () => {
        throw new Error(
          'a landed batch must not linearly scan query membership per row',
        )
      },
    })
    let runs = 0
    stop = effect(() => {
      ids.value
      runs++
    })
    // Volatile columns and unrelated matching rows leave the ordered set asleep.
    applyLocal(pin(a, 1, 9))
    applyLocal(
      Array.from({ length: 64 }, () => pin(crypto.randomUUID(), 3, 0)).flat(),
    )
    applyLocal(pin(outside, 3, 0))
    assertEquals(runs, 1)
    assertEquals([...ids.peek()], members)
    applyLocal(pin(a, 10, 9))
    assertEquals(runs, 2)
    assertEquals(ids.peek(), members)
    // A replacement updates the membership index; local edits cannot remove
    // a server member merely because it no longer matches the predicate.
    await remote.say({ id: wire.id, reset: true, bundles: bundles([b]) })
    let replaced = runs
    applyLocal(pin(a, 20, 9))
    assertEquals(runs, replaced)
    applyLocal([{
      eid: b,
      name: 'pin',
      comp: { canvas: crypto.randomUUID(), x: 30 },
    }])
    assertEquals(runs, replaced + 1)
    assertEquals(ids.peek(), [b])
  } finally {
    stop()
    dropQuery(preds)
    remote.free()
    cache.value = {}
    resetSignals()
    config.host = priorHost
  }
})

// T-21490: per-client singletons — cursor, camera, fold, shelf — ride one small
// server sub per component per tab (`.fold.client=<uuid>`, …), held for the
// tab's life; the readers stay LOCAL lookups over the rows they stream, so
// visiting boards or canvases opens no further wire subs.
test('client singletons: three tab subs, local reads, isolation (T-21490)', () => {
  let RealWS = (globalThis as { WebSocket: unknown }).WebSocket
  ;(globalThis as { WebSocket: unknown }).WebSocket = class {
    readyState = 0
    onopen: unknown = null
    onmessage: unknown = null
    onclose: unknown = null
    send() {}
    addEventListener() {}
    close() {}
  }
  let probe =
    (globalThis as unknown as { __probe: { subN: () => number } }).__probe
  let A = 'aaaa0000-0000-4000-8000-0000000000aa'
  let B = 'bbbb0000-0000-4000-8000-0000000000bb'
  let CV = 'cccc0000-0000-4000-8000-0000000000cc'
  let T = 'eeee0000-0000-4000-8000-0000000000ee'
  let b1 = 'b1b10000-0000-4000-8000-0000000000b1'
  let b2 = 'b2b20000-0000-4000-8000-0000000000b2'
  let holds: (() => void)[] = []
  try {
    cache.value = {
      [T]: { entity: { eid: T, num: 1 }, canvas: { eid: T } },
      [CV]: { entity: { eid: CV, num: 2 }, canvas: { eid: CV } },
      ca: {
        entity: { eid: 'ca', num: 3 },
        cursor: { eid: 'ca', client: A, target: T },
      },
      fa: {
        entity: { eid: 'fa', num: 4 },
        fold: { eid: 'fa', client: A, board: b1, statuses: 'open' },
      },
      ka: {
        entity: { eid: 'ka', num: 6 },
        camera: {
          eid: 'ka',
          client: A,
          canvas: CV,
          x: 7,
          y: 8,
          zoom: 1,
          w: 1,
          h: 1,
        },
      },
      cb: {
        entity: { eid: 'cb', num: 7 },
        cursor: { eid: 'cb', client: B, target: CV },
      },
    }
    // Each sub line names its component, proven round-trippable to the wire.
    let preds = resolveRefs(parseQuery(`.fold.client=${A}`), findEid)
    assertEquals(predsToQuery(preds), `.fold.client=${A}`)
    let n0 = probe.subN()
    // A read opens nothing; the app's hold opens one sub per component.
    assertEquals(myCursor(A)?.target, T)
    assertEquals(probe.subN(), n0)
    holds.push(owned({ client: A }))
    // Every singleton read for A answers A's rows through its three wire subs.
    assertEquals(myCursor(A)?.target, T)
    assertEquals(foldFor(A, b1)?.statuses, 'open')
    assertEquals(foldFor(A, b2), undefined) // a second board: no second sub
    assertEquals(myCamera(A, CV)?.x, 7)
    assertEquals(probe.subN(), n0 + 3)
    // Isolation: A's reads never surface B's rows; B's hold adds ITS subs.
    holds.push(owned({ client: B }))
    assertEquals(myCursor(B)?.target, CV)
    assertEquals(probe.subN(), n0 + 6)
    // The tab sub streams a new fold row for A — the local reader sees it.
    landSub({
      sub: `q:${JSON.stringify(preds)}`,
      changes: [
        { eid: 'f2', name: 'entity', comp: { eid: 'f2', num: 9 } },
        {
          eid: 'f2',
          name: 'fold',
          comp: { eid: 'f2', client: A, board: b2, statuses: 'wip' },
        },
      ],
    })
    assertEquals(foldFor(A, b2)?.statuses, 'wip')
    assertEquals(probe.subN(), n0 + 6) // still no per-shape subs
  } finally {
    for (let free of holds) free()
    ;(globalThis as { WebSocket: unknown }).WebSocket = RealWS
  }
})

// A live query is owned by the component that draws it (T-131877): reads open
// nothing, a mounted owner opens its line, and its unmount closes it.
test('reads open nothing; a mounted owner opens and its unmount closes', () => {
  let sent: { subscribe?: string; unsubscribe?: string }[] = []
  let prior = useRoute((f) => void sent.push(f as typeof sent[number]))
  let preds = resolveRefs(parseQuery('.doc.title=unowned'), findEid)
  try {
    queryEids(preds).value
    querySubscription(preds)
    aggValue('tally:sleeping')
    boardTally(ent('sleeping'))
    clientSubscription('unowned-client')
    assertEquals(sent, [])
    let free = owned({ query: preds })
    assertEquals(sent.flatMap((f) => f.subscribe ?? []), [
      '.doc.title=unowned&*',
    ])
    free()
    assertEquals(sent.filter((f) => f.unsubscribe).length, 1)
  } finally {
    useRoute(prior)
  }
})

// An unheld local door must never resurrect a released view's subscription.
test(
  'local reverse reads never dial, including one read per entry (T-37033)',
  () => {
    let frames: unknown[] = []
    let restore = useRoute((frame) => frames.push(frame))
    let target = 'dddd3703-0000-4000-8000-000000000011'
    let actor = 'dddd3703-0000-4000-8000-000000000012'
    cache.value = {
      board: { board: { eid: 'board', query: `.filed.project=${target}` } },
      chat: { chat: { eid: 'chat', actor, target } },
      result: { result: { eid: 'result', call: target } },
    }
    try {
      assertEquals(boardsOver(target), ['board'])
      assertEquals(chatFor(actor, target)?.eid, 'chat')
      assertEquals(backlinks(target).some((b) => b.via == 'result.call'), true)
      for (let i = 0; i < 200; i++) {
        backlinks(`dddd3703-0000-4000-8000-${String(i).padStart(12, '0')}`)
      }
      // A new route is handed the releases earlier tests left queued; what
      // this test must not send is a subscription.
      assertEquals(
        frames.filter((f) => !Object.hasOwn(f as object, 'unsubscribe')),
        [],
      )
    } finally {
      useRoute(restore)
      cache.value = {}
      resetSignals()
    }
  },
)

test('an empty browser query is locally empty, never an unsupported remote ask', () => {
  let prior = config.host
  config.host = 'browser.test'
  let preds = parseQuery('')
  try {
    let ids = holdQuery(preds)
    assertEquals(ids.peek(), [])
    dropQuery(preds)
  } finally {
    config.host = prior
  }
})

let commentA = crypto.randomUUID(), commentB = crypto.randomUUID()
test('comment badges share a target tally, refcount it, and reopen it', async () => {
  let sent: Record<string, unknown>[] = []
  let prior = useRoute((f) => sent.push(f as Record<string, unknown>))
  let a = commentA, b = commentB
  let value = commentCount(a)
  let off = holdCommentCount(a)
  let rest = owned({ comments: a }, { comments: b })
  try {
    await Promise.resolve()
    let asks = () =>
      sent.filter((f) => String(f.subscribe).includes('.tally=comment.target'))
    assertEquals(asks().length, 1)
    assertEquals(String(asks()[0].subscribe).includes(a), true)
    assertEquals(String(asks()[0].subscribe).includes(b), true)
    landSub({
      sub: 'agg:comments',
      changes: [],
      replace: true,
      agg: { [a]: 7 },
    })
    assertEquals(value.value, 7)
    off()
    await Promise.resolve()
    assertEquals(asks().length, 1)
    rest()
    await Promise.resolve()
    assertEquals(sent.some((f) => f.unsubscribe == asks()[0].id), true)
    let again = holdCommentCount(a)
    await Promise.resolve()
    landSub({
      sub: 'agg:comments',
      changes: [],
      replace: true,
      agg: { [a]: 9 },
    })
    assertEquals(value.value, 9)
    again()
    await Promise.resolve()
  } finally {
    useRoute(prior)
  }
})

// A location-less process (a test) has NO server until it names one. The
// default used to be the owner's dev port, so any test that mounted a view
// streamed the live graph into the module-global cache and read it back as
// fixture data. Two halves: the default is nothing, and nothing refuses.
test('no location, no host: nothing dials a server we never named', () => {
  assertEquals(hostFrom(undefined), '')
  assertEquals(hostFrom({ host: 'graph.example:8080' }), 'graph.example:8080')
  let prior = config.host
  config.host = ''
  let RealWS = (globalThis as { WebSocket: unknown }).WebSocket
  let dialed: string[] = []
  ;(globalThis as { WebSocket: unknown }).WebSocket = class {
    constructor(url: string) {
      dialed.push(url)
    }
  }
  try {
    assertThrows(() => base(), Error, 'no server host')
    owned({ entries: 'probe' })()
    assertEquals(dialed, [])
  } finally {
    ;(globalThis as { WebSocket: unknown }).WebSocket = RealWS
    config.host = prior
  }
})

test('findEid indexes human ids and short handles', () => {
  let one = 'abcdef10-0000-4000-8000-000000000001'
  let two = 'abcdef10-0000-4000-8000-000000000002'
  cache.value = {
    [one]: { entity: { eid: one, num: 31, prefix: 'T' }, task: { eid: one } },
  }
  assertEquals(findEid('T-31'), one)
  assertEquals(findEid('31'), one)
  assertEquals(findEid('#abcdef'), one)
  // A second entity under the same handle makes it ambiguous, live.
  applyLocal([{ eid: two, name: 'entity', comp: { eid: two, num: 32 } }])
  assertThrows(() => findEid('#abcdef'), Error, 'ambiguous')
  applyLocal([{ eid: two, name: 'entity', comp: null }])
  assertEquals(findEid('#abcdef'), one)
})

test('findEid reads an id as its prefix and number together', () => {
  cache.value = {
    t: { entity: { eid: 't', num: 7, prefix: 'T' } },
    m: { entity: { eid: 'm', num: 7, prefix: 'M' } },
    // a number stored without a letter answers only as a bare number
    old: { entity: { eid: 'old', num: 8 } },
  }
  assertEquals(['T-7', 'm-7', 'Q-7', 'T-8', 'M-8', '8'].map(findEid), [
    't',
    'm',
    undefined,
    undefined,
    undefined,
    'old',
  ])
  assertThrows(() => findEid('7'), Error, 'ambiguous') // two series hold it
  applyLocal([{ eid: 'm', name: 'entity', comp: null }])
  assertEquals(findEid('7'), 't')
})

test('server-resolve: an unloaded id resolves through one addressed sub', async () => {
  clearResolved()
  cache.value = {}
  let eid = 'aaaaaaaa-0000-4000-8000-000000000099'
  let f = stubResolve((id) =>
    id == 'T-99' ? { eid, num: 99, kind: 'task' } : null
  )
  try {
    // A first miss KICKS the fetch and returns undefined — never blocks — and
    // the token reads as resolving, not a premature miss.
    assertEquals(serverEid('T-99'), undefined)
    assertEquals(resolvingId('T-99'), true)
    // A second read before the answer lands reuses the in-flight resolve.
    assertEquals(serverEid('T-99'), undefined)
    await until(() => serverEid('T-99') == eid)
    // Naming-only, resolvable by eid too (the reverse read a crumb uses).
    assertEquals(serverName(eid), { eid, num: 99, kind: 'task' })
    assertEquals(resolvingId('T-99'), false)
    assertEquals(f.calls, ['T-99']) // deduped: one round trip, not per read
  } finally {
    f.restore()
  }
})

test('server-resolve: a 404 is a genuine miss — Lost, and no retry storm', async () => {
  clearResolved()
  cache.value = {}
  let f = stubResolve(() => null)
  try {
    let gen = resolveGen.value
    assertEquals(serverEid('T-404'), undefined)
    await until(() => resolveGen.value > gen)
    // null (gone), not undefined (pending): the router shows Lost, not a
    // spinner. And the cached null stops any re-kick.
    assertEquals(serverName('T-404'), null)
    assertEquals(resolvingId('T-404'), false)
    for (let i = 0; i < 20; i++) serverEid('T-404')
    assertEquals(f.calls.length, 1)
  } finally {
    f.restore()
  }
})

// What the page tracker hears while `run` runs: the console's errors.
let errorsDuring = async (run: (heard: unknown[]) => Promise<void>) => {
  let heard: unknown[] = []
  let original = console.error
  console.error = (line) => void heard.push(line)
  try {
    await run(heard)
  } finally {
    console.error = original
  }
  return heard
}

// Every list of an entity's links (Show's, Relate's, the Meta tallies, Debug,
// the Markdown frontmatter) reads ent()'s refs and kids and parents().
test('an entity lists its links, not what cites it or what it cites', () => {
  deps.value = [
    { parent: 'project', type: 'contains', child: 'task' },
    { parent: 'task', type: 'reads', child: 'part' },
    { parent: 'task', type: 'contains', child: 'kid' },
    { parent: 'entry', type: 'referenced', child: 'task' },
    { parent: 'task', type: 'referenced', child: 'cited' },
  ]
  try {
    let e = ent('task')
    assertEquals(
      [
        parents('task').map((d) => d.parent),
        e.refs.map((r) => r.child),
        e.kids.map((k) => k.eid),
      ],
      [['project'], ['part'], ['kid']],
    )
  } finally {
    deps.value = []
  }
})

test('server-resolve: a page read of an id that names nothing is Lost, not a failure', async () => {
  clearResolved()
  cache.value = {}
  let wire = host((a) =>
    a.subscribe.includes('T-404')
      ? { refused: { error: 'Refused', message: 'T-404 names nothing' } }
      : undefined
  )
  let free = () => {}
  try {
    let heard = await errorsDuring(async () => {
      serverEid('T-404')
      free = owned({ entity: 'T-404' })
      // Seen gone a turn after its frame landed, by when every refusal's
      // report in that frame has been decided.
      await until(() => goneId('T-404'), { poll: 0 })
    })
    assertEquals(heard, [])
  } finally {
    free()
    wire.free()
  }
})

test('server-resolve: a refused page read of an id that names something is a failure', async () => {
  clearResolved()
  cache.value = {}
  let eid = 'eeeeeeee-0000-4000-8000-000000000005'
  let wire = host((a) =>
    a.subscribe.startsWith('.edge.from=')
      ? { refused: { error: 'Unknown', message: 'no such component: tends' } }
      : a.subscribe.startsWith('.entity.eid=T-5')
      ? { bundles: [{ entity: { eid, num: 5 }, task: {} }] }
      : undefined
  )
  let free = () => {}
  try {
    let heard = await errorsDuring(async (heard) => {
      serverEid('T-5')
      free = owned({ entity: 'T-5' })
      await until(() => heard.length > 0, { poll: 0 })
    })
    assertEquals(heard, ['live client — Unknown: no such component: tends'])
  } finally {
    free()
    wire.free()
  }
})

// A line the person typed is refused for their input (bug c99f1e2e): the page
// shows the refusal and nothing reports it; the same line held by code is a bug.
for (let typed of [true, false]) {
  test(`a refused query ${typed ? 'the person typed is its answer' : 'code holds is a failure'}`, async () => {
    let wire = host((a) =>
      a.subscribe.startsWith('.doc.title=nosuch')
        ? {
          refused: { error: 'Unknown', message: 'no component called letter' },
        }
        : undefined
    )
    let preds = resolveRefs(parseQuery('.doc.title=nosuch'), findEid)
    let free = () => {}
    try {
      let heard = await errorsDuring(async () => {
        free = owned({ query: preds, source: '.doc.title=nosuch', typed })
        await until(
          () => querySubscription(preds)?.state.status == 'failed',
          { poll: 0 },
        )
        await tick()
      })
      assertEquals(
        heard,
        typed ? [] : ['live client — Unknown: no component called letter'],
      )
    } finally {
      free()
      wire.free()
    }
  })
}

test('server-resolve: a hanging server never stalls nav, never storms, and its late answer lands', async () => {
  clearResolved()
  cache.value = {}
  let time = clock()
  let prior = useClock(time)
  let eid = 'cccccccc-0000-4000-8000-000000000007'
  let asked: Ask | undefined
  let f = stubResolve((_id, a) => {
    asked = a
    return undefined
  })
  try {
    // The read returns immediately though the wire hangs — routing/crumbs
    // never block on a slow resolve (the risk this leaf guards).
    assertEquals(serverEid('T-7'), undefined)
    assertEquals(resolvingId('T-7'), true)
    // A minute of reads while it hangs never launches a second request.
    for (let i = 0; i < 6; i++) {
      serverEid('T-7')
      await time.advance(10_000)
    }
    assertEquals([f.calls.length, resolvingId('T-7')], [1, true])
    // However late the answer comes, it lands.
    await f.wire.say({
      id: asked!.id,
      bundles: [{ entity: { eid, num: 7 }, task: {} }],
    })
    assertEquals([serverEid('T-7'), resolvingId('T-7')], [eid, false])
  } finally {
    f.restore()
    useClock(prior)
  }
})

test('server-resolve: a reconnect reseed clears the sidecar', async () => {
  clearResolved()
  cache.value = {}
  let eid = 'dddddddd-0000-4000-8000-000000000005'
  let f = stubResolve(() => ({ eid, num: 5, kind: 'task' }))
  try {
    serverEid('T-5')
    await until(() => serverName(eid) != null)
    // A wholesale reseed (reconnect) may now hold what was resolved remotely,
    // so the sidecar is dropped and the next read re-resolves.
    resetSignals()
    assertEquals(serverName(eid), undefined) // dropped — and this re-kicks
    await until(() => serverName(eid) != null) // let the re-kick settle (no leak)
  } finally {
    f.restore()
  }
})

// The pending-wake membership, a query over the wake.target reverse index. It
// anchors on the index — one candidate read, not a whole-graph scan — and its
// signal wakes ONLY when this session's wake membership changes.
let SOON = '2026-09-25T12:00:00Z', NOW = '2026-09-25T12:00:01Z'
let pendingWakeQ = (session: string) =>
  resolveRefs(parseQuery(`.wake.target=${session} !fired`), findEid)

test('queryEids resolves pending wakes off the reverse index, narrowly', () => {
  cache.value = {
    session: {
      entity: { eid: 'session', num: 1, prefix: 'S' },
      session: { eid: 'session', id: 's' },
    },
    other_session: {
      entity: { eid: 'other_session', num: 2, prefix: 'S' },
      session: { eid: 'other_session', id: 'o' },
    },
    wake: {
      entity: { eid: 'wake', num: 3, prefix: 'W' },
      wake: { eid: 'wake', at: SOON, target: 'session' },
    },
  }
  deps.value = []
  let mine = holdQuery(pendingWakeQ('session'))
  assertEquals(mine.value, ['wake'])

  let runs = 0
  let stop = effect(() => {
    mine.value
    runs++
  })
  try {
    // A wake for a DIFFERENT session — membership unchanged, zero re-render.
    applyLocal([
      {
        eid: 'other_wake',
        name: 'wake',
        comp: { at: SOON, target: 'other_session' },
      },
    ])
    assertEquals(runs, 1)
    // An unrelated doc edit — likewise nothing.
    applyLocal([{ eid: 'other_session', name: 'doc', comp: { title: 'x' } }])
    assertEquals(runs, 1)
    // THIS wake fires — membership drops, the dot re-renders once.
    applyLocal([{ eid: 'wake', name: 'fired', comp: { at: NOW } }])
    assertEquals(mine.value, [])
    assertEquals(runs, 2)
  } finally {
    stop()
    dropQuery(pendingWakeQ('session'))
  }
})

// T-37445: a strip of session dots asks the same per-row question once per
// session; each resolves over the rows the strip's ONE defining sub holds, so
// no dot opens a server sub of its own.
test('subscription failures persist until a successful replacement', () => {
  let sub = 'entries:failure-state-test'
  landSub({
    sub,
    changes: [],
    replace: true,
    error: 'source unreadable',
  })
  assertEquals(subscriptionState(sub), {
    status: 'failed',
    reason: 'source unreadable',
    reference: sub,
  })

  // An unrelated cache publication is not a subscription recovery.
  applyLocal([{
    eid: 'unrelated-failure-state-test',
    name: 'entity',
    comp: { num: 1 },
  }])
  assertEquals(subscriptionState(sub).status, 'failed')

  landSub({ sub, changes: [], replace: true })
  assertEquals(subscriptionState(sub), {
    status: 'ready',
    eids: new Set<string>(),
  })
})

// The census is an AGGREGATE, not a task stream (D-22567 §1): once the server
// answers `.distinct=filed.domain` the well reads THAT, with no task in the
// cache to reduce. The local pass above is the pre-answer courtesy, not the
// source of truth.
test('domains: the server distinct wins over the working set', () => {
  fill([['T', 'Ops']])
  assertEquals(domains.value, ['Ops'])
  let free = owned({ agg: domains.agg, line: domains.line })
  try {
    landSub({ sub: domains.agg, replace: true, agg: { Fable: 1, Eng: 1 } })
    assertEquals(domains.value, ['Eng', 'Fable'])
    // A later answer moves it without a task changing hands.
    landSub({ sub: domains.agg, replace: true, agg: { Fable: 1, Ops: 1 } })
    assertEquals(domains.value, ['Fable', 'Ops'])
  } finally {
    free()
  }
  // Released, the well answers from the working set again.
  assertEquals(domains.value, ['Ops'])
})

// A board now renders from the server's subscription (subEids); the local query
// door is the pre-flip agreement check beside it, taken at the render that
// actually reads them. So the counter counts once a render has BOTH doors: the
// subscription's members and the query door resolved against the same cache.
// Before the first sub frame the query door answers alone and there is nothing
// to compare — the deferred counter stays null, which a probe must not mistake
// for "no divergence found".
test('a board cache prime opens no second unwindowed subscription', () => {
  cache.value = {
    board_prime: {
      entity: { eid: 'board_prime', num: 1, prefix: 'B' },
      board: { eid: 'board_prime', query: '.task' },
    },
    task_prime: {
      entity: { eid: 'task_prime', num: 2, prefix: 'T' },
      task: { eid: 'task_prime' },
      filed: { eid: 'task_prime', priority: 1 },
    },
  }
  let sent: { subscribe?: string }[] = []
  let restore = useRoute((frame) =>
    void sent.push(frame as typeof sent[number])
  )
  let drop = boardSub(ent('board_prime'))
  try {
    assertEquals(boardTasks(ent('board_prime')).map((e) => e.eid), [
      'task_prime',
    ])
    assertEquals(sent.flatMap((f) => f.subscribe ?? []), [
      '.task&.limit=400&*',
    ])
  } finally {
    drop()
    unsubscribe('board:board_prime')
    useRoute(restore)
  }
})

// A frame's rows as the host sends them: whole, never a bare spine.
let whole = (...eids: string[]): Change[] =>
  eids.flatMap((eid) =>
    Object.entries(cache.peek()[eid] ?? {}).map(([name, comp]) => ({
      eid,
      name,
      comp: comp as Record<string, unknown>,
    }))
  )

test('the agreement counter counts when both doors answer', async () => {
  config.agreement = true
  cache.value = {
    board: {
      entity: { eid: 'board', num: 1, prefix: 'B' },
      board: { eid: 'board', query: '.task.status=open' },
    },
    t1: {
      entity: { eid: 't1', num: 2, prefix: 'T' },
      task: { eid: 't1' },
      filed: { eid: 't1', priority: 1 },
    },
  }
  // What a Board view does on mount: register the subscription, then render.
  let drop = boardSub(ent('board'))
  try {
    // Before the first sub frame the query door answers alone — nothing yet to
    // compare it against.
    assertEquals(boardTasks(ent('board')).map((e) => e.eid), ['t1'])
    assertEquals(subscriptionChecks(), undefined)

    // The subscription's first frame lands, carrying the rows it holds.
    landSub({
      sub: 'board:board',
      changes: whole('t1'),
      replace: true,
    })
    assertEquals(subEids('board:board')?.size, 1)

    // Now a render has the sub's members AND resolves the query door beside
    // them: the two are compared.
    assertEquals(boardTasks(ent('board')).map((e) => e.eid), ['t1'])
    // Poll the off-thread agreement counter instead of guessing its latency.
    let counts = await until(() => {
      let c = subscriptionChecks()
      return c && (c.agreements ?? 0) > 0 ? c : undefined
    }, { label: 'the agreement counter to count' })
    assertEquals(counts?.divergences, 0)
    assertEquals((counts?.agreements ?? 0) > 0, true, 'the counter counted')
  } finally {
    config.agreement = false
    drop()
    unsubscribe('board:board')
  }
})

// A board IS a saved query, so the server's subscription is its membership: the
// render reads subEids, not a cache scan. The first frame paints it, and a
// maintenance frame that adds or drops an eid moves the board live — the join/
// leave the boot flip needs to keep working under a partial cache (T-18099).
test('a board renders from the subscription and tracks joins and leaves', () => {
  cache.value = {
    board: {
      entity: { eid: 'board', num: 1, prefix: 'B' },
      board: { eid: 'board', query: '.task.status=open' },
    },
    t1: {
      entity: { eid: 't1', num: 2, prefix: 'T' },
      task: { eid: 't1' },
      filed: { eid: 't1', priority: 1 },
    },
    t2: {
      entity: { eid: 't2', num: 3, prefix: 'T' },
      task: { eid: 't2' },
      filed: { eid: 't2', priority: 2 },
    },
  }
  deps.value = []
  let drop = boardSub(ent('board'))
  try {
    // The server's first frame IS the membership — the render reads it.
    landSub({
      sub: 'board:board',
      replace: true,
      changes: whole('t1'),
    })
    assertEquals(boardTasks(ent('board')).map((e) => e.eid), ['t1'])

    // A task joins the query: a maintenance frame adds it and the board picks
    // it up live — no cache scan, no per-patch re-test.
    landSub({
      sub: 'board:board',
      changes: whole('t2'),
    })
    assertEquals(
      boardTasks(ent('board')).map((e) => e.eid).toSorted(),
      ['t1', 't2'],
    )

    // A task leaves the query: the server drops it from THIS sub (it still
    // exists), and the board drops it too.
    landSub({ sub: 'board:board', changes: [], drop: ['t1'] })
    assertEquals(boardTasks(ent('board')).map((e) => e.eid), ['t2'])
  } finally {
    drop()
    unsubscribe('board:board')
  }
})

// boardPost is the face split, wherever the members come from: the server can
// stream the board's own eid and chrome (a comment, a card) into the sub's set,
// and boardPost still keeps them out — the whole-graph face drops comment/card/
// self, the tasks face keeps only task-bearing rows.
test('boardPost excludes chrome and self from the subscription members', () => {
  cache.value = {
    board: {
      entity: { eid: 'board', num: 1, prefix: 'B' },
      doc: { eid: 'board', title: 'feed', body: '' },
      board: { eid: 'board', query: '.order=hot' },
    },
    task: {
      entity: { eid: 'task', num: 2, prefix: 'T' },
      task: { eid: 'task' },
      filed: { eid: 'task', priority: 1 },
    },
    note: {
      entity: { eid: 'note', num: 3, prefix: 'C' },
      comment: { eid: 'note', target: 'task' },
    },
    card: {
      entity: { eid: 'card', num: 4 },
      card: { eid: 'card', target: 'task', view: 'Full' },
    },
  }
  deps.value = []
  let drop = boardSub(ent('board'))
  try {
    landSub({
      sub: 'board:board',
      replace: true,
      changes: whole('board', 'task', 'note', 'card'),
    })
    assertEquals(boardAll(ent('board')).map((e) => e.eid), ['task'])
    assertEquals(boardTasks(ent('board')).map((e) => e.eid), ['task'])
  } finally {
    drop()
    unsubscribe('board:board')
  }
})

// T-37450: a painted tab keeps what it painted through a lost socket. The
// poller gets the SOCKET back once the server answers; it never reloads the
// page, and the rows in the cache are untouched the whole time.
test('a lost socket reconnects in place; the painted cache survives', async () => {
  let D = 'd0c00000-0000-4000-8000-0000000000d0'
  cache.value = {
    [D]: { entity: { eid: D, num: 1 }, doc: { eid: D, title: 't', body: 'b' } },
  }
  let time = clock()
  let prior = useClock(time)
  let wire = host()
  let asks = () =>
    wire.asked().filter((a) => a.subscribe.startsWith(`.entity.eid=${D}`))
      .length
  let off = () => {}
  try {
    off = routeSub(D, ROW)
    await tick()
    assertEquals([wire.dials(), asks()], [1, 1])
    wire.drop()
    // Down: nothing painted changes.
    await time.advance(100)
    assertEquals(ent(D).doc?.title, 't')
    // Back: one new socket, the same rows, and the line asked again on it.
    await time.advance(1_000)
    await tick()
    assertEquals([wire.dials(), asks()], [2, 2])
    assertEquals(ent(D).doc?.title, 't')
  } finally {
    off()
    wire.free()
    useClock(prior)
  }
})

// T-37445: every frame the socket carried by the time the timer turns lands
// in one batch, so a burst of answers is one render pass, not one per frame.
test('frames that arrive together land in one batch', async () => {
  let ids = ['a', 'b', 'c'].map((c) =>
    `b0000000-0000-4000-8000-00000000000${c}`
  )
  cache.value = {}
  let wire = host()
  let offs: (() => void)[] = []
  try {
    offs = ids.map((id) => routeSub(id, ROW))
    await tick()
    let runs = 0
    let stop = effect(() => {
      cache.value
      runs++
    })
    let before = runs
    for (let [i, eid] of ids.entries()) {
      let ask = wire.asked().find((a) =>
        a.subscribe.startsWith(`.entity.eid=${eid}`)
      )!
      wire.say({
        id: ask.id,
        bundles: [{ entity: { eid, num: 20 + i }, doc: { title: `t${i}` } }],
      })
    }
    await until(() => ent(ids[2]).doc?.title == 't2')
    assertEquals(ids.map((id) => ent(id).doc?.title), ['t0', 't1', 't2'])
    assertEquals(runs - before, 1)
    stop()
  } finally {
    for (let off of offs) off()
    wire.free()
  }
})

// The client half of the aggregate wire (T-21283): the server's initial tally
// REPLACES the local count and is authoritative from then on; delta frames
// merge (n=0 drops the key); rows never ride, so the cache is untouched.
test('each aggregate frame replaces the whole tally', () => {
  let X = 'cccc0000-0000-4000-8000-000000000011'
  let Y = 'cccc0000-0000-4000-8000-000000000012'
  cache.value = {
    c1: {
      entity: { eid: 'c1', num: 1, prefix: 'C' },
      comment: { eid: 'c1', target: X },
    },
  }
  let x = commentCount(X)
  let y = commentCount(Y)
  let offX = holdCommentCount(X), offY = holdCommentCount(Y)
  try {
    assertEquals(x.value, 1) // local prime — the working-set count
    // The server answers the whole tally: X has three comments beyond the
    // working set, Y one — authoritative over the local scan.
    landSub({ sub: 'agg:comments', agg: { [X]: 3, [Y]: 1 } })
    assertEquals(x.value, 3)
    assertEquals(y.value, 1)
    // The next answer is whole too: a target it leaves out has none.
    landSub({ sub: 'agg:comments', agg: { [X]: 4 } })
    assertEquals(x.value, 4)
    assertEquals(y.value, 0)
    assertEquals(Object.keys(cache.value).length, 1) // no rows landed
  } finally {
    offX()
    offY()
  }
})

// T-37445: a list of tiles is ONE addressed sub, named by its ids, so ten
// reference rows cost one serve and one frame instead of ten route subs.
let rowIds = ['a', 'b', 'c'].map((c) =>
  `c0000000-0000-4000-8000-00000000000${c}`
)
let rowName = `rows:${rowIds.join(',')}`
let rowChanges = rowIds.flatMap((eid, i) => [
  { eid, name: 'entity', comp: { eid, num: 30 + i } },
  { eid, name: 'doc', comp: { eid, title: `r${i}` } },
])
test('a list of rows is held in one sub and freed by its last holder', async () => {
  let sent: Record<string, unknown>[] = []
  let prior = useRoute((f) => sent.push(f as Record<string, unknown>))
  let ids = rowIds, name = rowName
  let offs = [rowsSub(ids), rowsSub(ids)]
  try {
    await Promise.resolve()
    let asks = sent.filter((f) =>
      f.subscribe == `.entity.eid=${ids.join(',')}&*`
    )
    assertEquals(asks.length, 1)
    landSub({
      sub: name,
      replace: true,
      changes: rowChanges,
    })
    assertEquals(ids.map((id) => ent(id).doc?.title), ['r0', 'r1', 'r2'])
    // Two holders, one sub: the first drop keeps it, the last one frees it.
    offs.shift()!()
    await Promise.resolve()
    assertEquals(sent.some((f) => f.unsubscribe == asks[0].id), false)
    offs.shift()!()
    await Promise.resolve()
    assertEquals(sent.some((f) => f.unsubscribe == asks[0].id), true)
  } finally {
    for (let off of offs) off()
    unsubscribe(name)
    useRoute(prior)
  }
})
