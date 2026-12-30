// A kept statement answers what the binder would, whatever a caller changes
// between calls: operands, options, the clock, the catalog, the extensions.
import { equal, ok, test } from '@yaks/testing'
import {
  and,
  eq,
  gt,
  le,
  limit,
  list,
  or,
  order,
  parse,
  type Pred,
  present,
  time,
} from '@yaks/query'
import { loadVocab, type Presence } from '@yaks/vocab'
import { bind, type BindOpts, sourceScreen as unkept } from './bind.ts'
import {
  as,
  compile,
  type Compiled,
  type Extension,
  lit,
  type Screen,
  select,
  sourceScreen,
  val,
} from './mod.ts'
import { render } from './render.ts'
import { cardinality, statement, writing } from './statement.ts'
import { vacant } from './vacant.ts'

let vocab = loadVocab({
  $defs: {
    link: {
      component: true,
      properties: {
        left: { type: 'string', ref: 'entity' },
        right: { type: 'string', ref: 'entity' },
      },
    },
    mark: {
      component: true,
      properties: { owner: { type: 'string', ref: 'entity' } },
    },
    one: { component: true },
    two: { component: true },
  },
})
let eid = (n: number) =>
  `11111111-1111-1111-1111-${n.toString(16).padStart(12, '0')}`
let query = (a: string, b = a) =>
  and(or(
    eq('link.left', list(a)),
    eq('link.right', list(b)),
    eq('mark.owner', list(a)),
  ))
// A kept statement's answer is the binder's, and observers read the same of it.
let counted = [{ n: 7, count: 7, value: 7 }]
let observed = (q: Compiled) => [
  statement(q),
  writing(q),
  cardinality(q, counted),
  vacant(q),
]
let agrees = (actual: Compiled, expected: Compiled) => {
  equal([actual.sql, actual.params], [expected.sql, expected.params])
  equal(observed(actual), observed(expected))
}
let same = (
  q: ReturnType<typeof and>,
  opts: BindOpts = {},
  expected?: Compiled,
) => {
  let actual = compile(q, vocab, opts)
  agrees(actual, expected ?? render(bind(q, vocab, opts)))
  return actual
}

for (let [a, b] of [[1, 1], [2, 2], [2, 3], [3, 2], [4, 4]]) {
  test(`reference operands retain identity: ${a}, ${b}`, () => {
    same(query(eid(a), eid(b)))
  })
}

test('a list of ids asked again with others binds the others', () => {
  same(and(eq('entity.eid', list(eid(5), eid(6)))))
  same(and(eq('entity.eid', list(eid(7), eid(8)))))
})

test('an edited identity AST binds its current operand', () => {
  let q = and(eq('entity.eid', eid(1)))
  same(q)
  ;(q.clauses[0] as Pred).value = { kind: 'scalar', raw: eid(2) }
  same(q)
})

// The options each row below starts from, compiled once on their own: the
// rows share that plan, and each checks it again before its change.
let start = (storageOrder: boolean): BindOpts => ({
  references: { [eid(1)]: 1, [eid(2)]: 1 },
  storageOrder,
})
for (let order of [false, true]) {
  test(`reference bindings start from their options: storage order ${order}`, () => {
    same(query(eid(1), eid(2)), start(order))
  })
}

for (
  let [name, change] of [
    ['integer', (opts: BindOpts) => {
      opts.references![eid(1)] = 2
    }],
    ['null', (opts: BindOpts) => {
      opts.references![eid(2)] = null
    }],
    ['unresolved and ordered', (opts: BindOpts) => {
      delete opts.references![eid(1)]
      opts.storageOrder = true
    }],
    ['replaced map', (opts: BindOpts) => {
      opts.references = { [eid(1)]: 2, [eid(2)]: 2 }
      opts.storageOrder = false
    }],
  ] as const
) {
  test(`reference bindings follow mutable options: ${name}`, () => {
    let opts = start(name == 'replaced map')
    let q = query(eid(1), eid(2))
    same(q, opts)
    change(opts)
    same(q, opts)
  })
}

test('an answer a caller changes leaves the next one whole', () => {
  let q = query(eid(7))
  for (let k = 0; k < 2; k++) {
    let answer = same(q)
    answer.sql = 'changed'
    answer.params.fill('changed')
  }
  same(query(eid(8)))
})

// A text extension that counts the queries it begins and keeps the last
// screen it was given.
type Begun = { begun: number; screen?: Screen }
let text = (said: Begun): Extension => ({
  name: 'text',
  begin: (s) => {
    said.begun++
    said.screen = s
  },
  compile: { text: () => val(true) },
})

test('unused extensions begin each query with its current screen', () => {
  let said: Begun = { begun: 0 }
  let opts: BindOpts = { extend: [text(said)], references: { [eid(1)]: 1 } }
  compile(query(eid(1)), vocab, opts)
  opts.references = { [eid(2)]: 9 }
  compile(query(eid(2)), vocab, opts)
  equal(said.begun, 2)
  equal(
    said.screen!()!.params,
    render(bind(query(eid(2)), vocab, { references: opts.references })).params,
  )
  equal(said.begun, 2)
})

test('an extension that comes to compile predicates is asked every time', () => {
  let said: Begun = { begun: 0 }
  let extension = text(said)
  let opts: BindOpts = { extend: [extension], references: { [eid(2)]: 9 } }
  let q = and(eq('link.left', eid(3)))
  compile(q, vocab, opts)
  let intercepted = 0
  extension.compile.pred = () => val(++intercepted)
  equal(compile(q, vocab, opts).params, [1])
  equal(compile(q, vocab, opts).params, [2])
  equal(said.begun, 3)
})

test('a begin hook that intercepts a warmed predicate runs once', () => {
  let begun = 0, intercept = false
  let extension: Extension = {
    name: 'changing',
    compile: {},
    begin: () => {
      begun++
      if (intercept) extension.compile.pred = () => val(1)
    },
  }
  let q = and(eq('link.right', eid(4))), opts = { extend: [extension] }
  compile(q, vocab, opts)
  intercept = true
  equal(compile(q, vocab, opts).params, [1])
  equal(begun, 2)
})

// A begin hook that changes the options' reference map: compiled with a
// reference plan and without, the answers agree, and the screen sees the map
// as begin left it.
let hooked = (
  value: number,
  replace: boolean,
  cached: boolean,
  path = 'mark.owner',
) => {
  let q = and(eq(path, eid(1)))
  let begun = 0, screen: Screen | undefined
  let opts: BindOpts = { references: { [eid(1)]: value } }
  opts.extend = [{
    name: 'references',
    compile: {},
    begin: (s) => {
      begun++
      screen = s
      if (replace) opts.references = { [eid(1)]: 9 }
      else opts.references![eid(1)] = 9
    },
  }]
  let out = cached ? compile(q, vocab, opts) : render(bind(q, vocab, opts))
  equal(begun, 1)
  equal(screen!()!.params, [9])
  return [out.sql, out.params]
}

test('begin preserves captured reference maps it replaces', () => {
  for (let value of [1, 2]) {
    equal(hooked(value, true, true), hooked(value, true, false))
  }
})

test('begin sees in-place changes to captured reference maps', () => {
  let path = 'link.left'
  equal(hooked(3, false, true, path), hooked(3, false, false, path))
})

test('a kept shape binds its call without beginning an extension', () => {
  let begun = 0
  let extension: Extension = { name: 'kept', compile: {}, begin: () => begun++ }
  let q = and(eq('mark.owner', eid(1)))
  let at = (ref: number) =>
    compile(q, vocab, { extend: [extension], references: { [eid(1)]: ref } })
  for (let ref of [1, 2, 3]) equal(at(ref).params, [ref])
  equal(begun, 2)
})

// How many times each read lowers its query, as an extension counts the
// queries it begins: a kept statement begins none.
let lowerings = () => {
  let begun = 0
  let extension: Extension = { name: 'kept', compile: {}, begin: () => begun++ }
  return (q: ReturnType<typeof and>, opts: BindOpts) => {
    let was = begun
    agrees(
      compile(q, vocab, { ...opts, extend: [extension] }),
      render(bind(q, vocab, opts)),
    )
    return begun - was
  }
}

// A store's file lacks the tables nothing has written yet (`absent`): one
// statement serves every file that answers alike for the tables it reads,
// however many others each lacks.
test('a kept statement serves each file that lacks the same tables it reads', () => {
  let read = lowerings()
  let q = and(or(eq('mark.owner', eid(1)), eq('link.left', eid(1))), limit(3))
  let files = [
    ['one'],
    ['one'],
    ['one'],
    ['one', 'two'],
    [],
    ['mark'],
    [
      'mark',
      'one',
    ],
    ['mark', 'two'],
    ['link'],
  ]
  equal(
    files.map((absent) => read(q, { absent, references: { [eid(1)]: 1 } })),
    [1, 1, 0, 0, 0, 1, 1, 0, 1],
  )
})

test('a kept statement serves each reader its scope names', () => {
  let read = lowerings(), q = and(present('one'), limit(4))
  let scope = (n: number) => ({
    visibility: { entity: and(eq('mark.owner', eid(n))) },
  })
  equal([5, 6, 7, 8].map((n) => read(q, scope(n))), [1, 1, 0, 0])
})

let words = loadVocab([...vocab.docs, {
  $defs: {
    virtual: {
      component: true,
      computed: true,
      properties: { value: { type: 'string' } },
    },
  },
}])

for (let mutate of ['spine', 'eids'] as const) {
  test(`begin restrictions use live options without rebuilding the captured spine: ${mutate}`, () => {
    let active = false, begun = 0
    let q = and(eq('link.left', eid(1)))
    let opts: BindOpts = {
      backed: {
        virtual: {
          rows: select({
            cols: [as(lit(1), 'entity'), as(lit(eid(1)), 'value')],
          }),
        },
      },
      tags: { virtual: '0'.repeat(32) },
      extend: [{
        name: 'mutating',
        compile: {},
        begin: () => {
          begun++
          if (!active) return
          if (mutate == 'eids') opts.eids = [eid(2)]
          else (q.clauses[0] as Pred).path = ['virtual', 'value']
        },
      }],
    }
    compile(q, words, opts)
    active = true
    let output = compile(q, words, opts)
    equal(begun, 2)
    opts.eids = undefined
    ;(q.clauses[0] as Pred).path = ['link', 'left']
    let expected = render(bind(q, words, opts))
    equal([output.sql, output.params], [expected.sql, expected.params])
  })
}

test('begin rewrites retain the ordinary binder refusal', () => {
  let q = and(eq('link.right', eid(1))), active = false
  let opts: BindOpts = {
    extend: [{
      name: 'refusal',
      compile: {},
      begin: () => {
        if (active) (q.clauses[0] as Pred).path = ['missing', 'value']
      },
    }],
  }
  compile(q, vocab, opts)
  active = true
  let refused = (compile: () => unknown) => {
    ;(q.clauses[0] as Pred).path = ['link', 'right']
    try {
      compile()
    } catch (e) {
      return [(e as Error).name, (e as Error).message]
    }
  }
  let expected = refused(() => bind(q, vocab, opts))
  ok(expected)
  equal(refused(() => compile(q, vocab, opts)), expected)
})

for (
  let [name, q, opts] of [
    ['list', and(eq('link.left', list(eid(1), eid(2)))), {}],
    ['window', and(eq('link.left', eid(1)), limit(1)), {
      references: { [eid(1)]: 1 },
    }],
    ['derived', and(eq('link.left', eid(1))), {
      derived: { 'link.left': { tag: 'eid', expr: () => val(eid(2)) } },
    }],
    ['visibility', and(eq('link.left', eid(1))), {
      visibility: { entity: `.entity.eid=${eid(2)}` },
    }],
    ['candidates', and(eq('link.left', eid(1))), { eids: [eid(2)] }],
    ['human identity', and(eq('entity.eid', '0'.repeat(40))), {}],
  ] as [string, ReturnType<typeof and>, BindOpts][]
) {
  // The binder's answer and the first two asks, the second the proof, worked
  // out as the file loads: the case times the third, the kept statement's
  // first hit, and holds all three to the binder's answer.
  let expected = render(bind(q, vocab, opts))
  let asked = [compile(q, vocab, opts), compile(q, vocab, opts)]
  test(`${name} shapes answer as the binder does, asked again`, () => {
    for (let actual of [...asked, compile(q, vocab, opts)]) {
      agrees(actual, expected)
    }
  })
}

test('declined list shapes retain changing operands', () => {
  same(and(eq('link.left', list(eid(3), eid(4)))))
})

test('catalog-sensitive predicates read each current snapshot', () => {
  let id = 1, asked = 0
  let archetypes = Object.assign(() => {
    asked++
    return [id]
  }, { held: true })
  let opts = { archetypes }
  let q = and(present('one'), present('two'), eq('link.left', eid(1)))
  let first = compile(q, vocab, opts)
  id = 2
  let second = compile(q, vocab, opts)
  ok(asked >= 2)
  ok(
    first.sql != second.sql ||
      JSON.stringify(first.params) != JSON.stringify(second.params),
  )
})

test('reference queries follow the current catalog held mode', () => {
  let archetypes = Object.assign(() => [1], { held: true })
  let opts = { archetypes }
  same(and(eq('link.left', eid(1))), opts)
  archetypes.held = false
  same(and(eq('link.left', eid(2))), opts)
})

// A shape asked at several moments, and with several root sets: each answer
// is the binder's own. The phrases include ones that round to a day, an hour
// or a month, which no fixed offset from the clock can stand for. A shape's
// second call is the first one bound into its kept statement.
let timed = loadVocab([...vocab.docs, {
  $defs: {
    run: {
      component: true,
      properties: {
        next: { type: 'string', format: 'date-time' },
        at: { type: 'number', format: 'date-time' },
        handler: { type: 'string' },
        seq: { type: 'integer' },
      },
    },
  },
}])
let moments = [
  Date.UTC(2026, 9, 20, 23, 59, 59, 999),
  Date.UTC(2028, 2, 31, 3, 4, 5, 6),
]
let timedSame = (q: ReturnType<typeof and>, opts: BindOpts) => {
  let actual = compile(q, timed, opts), expected = render(bind(q, timed, opts))
  equal([actual.sql, actual.params], [expected.sql, expected.params])
}
for (
  let phrase of [
    'now',
    '1 hour ago',
    'in 5m',
    'today',
    'this hour',
    '9am',
    '1 month ago',
    '2 years ago',
    'yesterday..now',
    '2026-10-20',
  ]
) {
  test(`a kept statement follows the clock: ${phrase}`, () => {
    let op = phrase.includes('..') ? eq : le
    let q = and(op('run.next', time(phrase)), op('run.at', time(phrase)))
    for (let now of moments) timedSame(q, { now })
  })
}

for (
  let calls of [
    [[1], [2]],
    [[3, 4], [5, 6]],
    [[7, 7], [8, 8]],
    [[9, 1, 9], [2, 3, 2]],
  ]
) {
  test(`a kept statement binds each call's roots: ${calls[0]}`, () => {
    let q = and(eq('run.handler', 'h'), le('run.next', time('now')))
    for (let ids of calls) timedSame(q, { now: moments[0], eids: ids.map(eid) })
  })
}

for (
  let calls of [[[1, 2], [3, 4]], [[7, 7], [8, 8]], [[8, 9, 10], [1, 2, 3]]]
) {
  test(`a kept statement binds lists of ids it excludes: ${calls[0]}`, () => {
    for (let ids of calls) {
      let q = and(eq('run.handler', 'h'), {
        kind: 'pred',
        path: ['entity', 'eid'],
        op: '!=',
        value: list(...ids.map(eid)),
      } as Pred, limit(1))
      timedSame(q, { now: moments[0], unordered: true })
    }
  })
}

// Each call's bounds on a number, asked in turn of one shape: a cursor read
// from the line after the last one read.
for (let calls of [[5, 6, 70], [0, 1, 2], [7, 7, 8], [9, 3, 2 ** 40]]) {
  test(`a kept statement binds each call's bounds on a number: ${calls}`, () => {
    for (let [k, n] of calls.entries()) {
      let q = and(
        gt('run.seq', n),
        le('run.seq', calls[(k + 1) % calls.length]),
        eq('run.handler', 'h'),
      )
      timedSame(q, { now: moments[0] })
    }
  })
}

test('a kept statement stops standing when the catalog answers otherwise', () => {
  let ids = [1]
  let archetypes = Object.assign(() => ids, { held: true })
  let q = and(present('one'), present('two'), eq('link.left', eid(1)))
  for (let next of [[1], [1], [2]]) {
    ids = next
    same(q, { archetypes })
  }
})

test('a kept statement binds the rows each open write moved', () => {
  // Each write's moved rows and the tables each now holds: the same shape
  // with other rows, then another row matching, none, and another count.
  let writes: [number, string[]][][] = [
    [[11, ['one']], [12, ['two']]],
    [[21, ['one']], [22, ['two']]],
    [[31, ['one']], [32, ['two']]],
    [[41, ['two']], [42, ['one']]],
    [[51, ['two']], [52, ['two']]],
    [[61, ['one']]],
    [[71, ['one']]],
    [[81, ['one']]],
    [],
    Array.from({ length: 40 }, (_, k) => [100 + k, ['one']]),
  ]
  let q = and(present('one'), eq('two', ''))
  for (let stable of [true, false]) {
    for (let rows of writes) {
      let archetypes = Object.assign(() => [1, 2], {
        held: true,
        pending: rows.length
          ? {
            ids: rows.map(([id]) => id),
            matching: (p: Presence) =>
              rows.filter(([, held]) =>
                (p.all ?? []).every((c) => held.includes(c)) &&
                !(p.none ?? []).some((c) => held.includes(c))
              ).map(([id]) => id),
          }
          : undefined,
      })
      let { sql, params } = same(q, { archetypes, stable })
      // The write's own rows are what is asked, bound or in the text.
      let said = sql + JSON.stringify(params)
      for (let [id] of rows) ok(said.includes(String(id)))
    }
  }
})

test('a read in an open write is lowered no more once its shape is kept', () => {
  let q = and(present('one'), eq('two', ''))
  let lowered = lowerings()
  let asked = [11, 21, 31, 41].map((id) => {
    let archetypes = Object.assign(() => [1, 2], {
      held: true,
      pending: { ids: [id, id + 1], matching: () => [id] },
    })
    return lowered(q, { archetypes, stable: true })
  })
  equal(asked, [1, 1, 0, 0])
})

// An Operator's step asks about 200 shapes, in the same order each time: a
// shelf that holds fewer drops each one before it is asked again.
test('a round of 250 shapes is lowered no more once each is kept', () => {
  let lowered = lowerings()
  let round = () =>
    Array.from(
      { length: 250 },
      (_, n) => lowered(and(present('one'), limit(n + 1)), {}),
    ).reduce((a, b) => a + b)
  round()
  round()
  equal(round(), 0)
})

test('a host that keeps statements by their text reads a list in one text', () => {
  let texts = new Set<string>()
  for (let n of [1, 2, 3, 4]) {
    let ids = [eid(n), eid(n + 10)]
    let references = { [ids[0]]: n, [ids[1]]: n + 10 }
    let q = and(eq('link.left', list(...ids)))
    texts.add(same(q, { references, stable: true }).sql)
  }
  equal(texts.size, 1)
})

test('a kept statement takes the road its census of a required component chooses now', () => {
  let held = 1_000
  let census = { held: () => held, largest: () => 3.2e6 }
  let q = and(present('one'), eq('link.left', eid(1)))
  let roads = new Set<string>()
  for (let next of [1_000, 1_000, 1_000, 3, 3]) {
    held = next
    roads.add(same(q, { census }).sql)
  }
  equal(roads.size, 2)
})

test('required components are read from the one the census counts fewest of', () => {
  let held: Record<string, number> = { one: 500_000, two: 46_000 }
  let census = { held: (c: string) => held[c], largest: () => 6.9e6 }
  let q = and(present('one'), present('two'))
  let from = (o: BindOpts) => same(q, o).sql.match(/ "eid" from "(\w+)"/)?.[1]
  let driver = () => from({ census })
  equal([driver(), driver(), driver()], ['two', 'two', 'two'])
  held = { one: 3, two: 46_000 }
  equal([driver(), driver()], ['one', 'one'])
  equal(from({}), 'one')
})

test('a kept statement takes the road its census chooses now', () => {
  let held = 19_000
  let census = { held: () => held, largest: () => 3.2e6 }
  let q = and(present('one'), order('entity.eid'), limit(1))
  let roads = new Set<string>()
  for (let next of [19_000, 19_000, 19_000, 10, 10]) {
    held = next
    roads.add(same(q, { census }).sql)
  }
  equal(roads.size, 2)
})

// A scope's screen is kept as a query is: each is the screen bind.ts lowers
// for the same call, at any moment, for any owner, under any census.
let screenSame = (entity: ReturnType<typeof and>, opts: BindOpts = {}) => {
  let o = { ...opts, visibility: { entity } }
  let actual = sourceScreen(timed, o)!, expected = unkept(timed, o)!
  equal([actual.sql, actual.params], [expected.sql, expected.params])
  return actual
}
for (let phrase of ['now', '1 hour ago', 'today', '1 month ago']) {
  test(`a kept screen follows the clock: ${phrase}`, () => {
    let scope = and(le('run.next', time(phrase)), eq('mark.owner', eid(1)))
    for (let now of [...moments, ...moments]) screenSame(scope, { now })
  })
}

test('a kept screen binds each owner', () => {
  for (let n of [1, 2, 3, 3]) screenSame(and(eq('mark.owner', eid(n))))
})

test('a kept screen answers as the census counts now', () => {
  let held = 1_000
  let census = { held: () => held, largest: () => 3.2e6 }
  for (let next of [1_000, 1_000, 1_000, 3, 3]) {
    held = next
    screenSame(and(present('one'), eq('link.left', eid(1))), { census })
  }
})

test('what a substring index finds is asked again each read', () => {
  let notes = loadVocab({
    $defs: {
      note: { component: true, properties: { text: { type: 'string' } } },
    },
  })
  let few = false
  let grams: Extension = {
    name: 'grams',
    compile: {},
    contains: () => ({ owners: select({ cols: [lit(7)] }), few }),
  }
  let read = () =>
    compile(parse('.note.text~=wyrm .limit=5'), notes, { extend: [grams] }).sql
  let walked = read()
  few = true
  ok(read() != walked)
  few = false
  equal(read(), walked)
})
