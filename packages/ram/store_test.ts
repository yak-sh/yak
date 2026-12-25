/// <reference lib="deno.ns" />
// The map itself: what a patch does to a record, what identity storage mints,
// what a query reads back, and what a rolled-back transaction leaves behind.
// The whole-stack agreement with a database lives in ./parity_test.ts.
//
// The vocabulary is @yaks/sqlite's shop fixture, so both test files in this
// package — and the adapter they hold against each other — speak one domain.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertThrows } from '@std/assert'
import { type Bundle, graph, mint, type Storage } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { matcher } from '@yaks/match'
import { shop } from '../sqlite/testing.ts'
import {
  bundles,
  corpus,
  DEAD,
  NOW,
  QUERIES,
  shop as books,
} from '../match/testing.ts'
import { ram, type RamOpts, type Store } from './mod.ts'

// The shop numbers: its entities are things a person points at by number, each
// in the series of its kind, and the sqlite store these are held against is
// opened the same way.
let SERIES = { doc: 'D', product: 'P', review: 'R', bookmark: 'B' }
let shopRam = (opts: RamOpts = {}) => ram(shop, { number: SERIES, ...opts })

let put = (s: Store, ...bundles: Bundle[]) => s.tx((tx) => tx.patch(bundles))
let at = (s: Store, eid: string) => s.tx((tx) => tx.get([eid]))[0]
let comp = (b: Bundle | undefined, name: string) =>
  (b?.[name] ?? {}) as Record<string, unknown>

test('a patch mints identity in first-touch order and says what it minted', () => {
  let s = shopRam()
  let born = put(
    s,
    { entity: { eid: 'p1' }, doc: { title: 'Mug' } },
    { entity: { eid: 'p2' }, doc: { title: 'Cup' } },
  )
  assertEquals(born, [
    { eid: 'p1', num: 1, prefix: 'D' },
    { eid: 'p2', num: 2, prefix: 'D' },
  ])
  assertEquals(put(s, { entity: { eid: 'p1' }, doc: { title: 'Mug II' } }), [])
  assertEquals(at(s, 'p1').entity, { eid: 'p1', num: 1, prefix: 'D' })
})

test('a scoped read keeps the number and its letter', () => {
  let s = shopRam()
  put(s, { entity: { eid: 'p1' }, doc: { title: 'Mug' } })
  let visibility = { entity: '.doc' }
  let entity = { eid: 'p1', num: 1, prefix: 'D' }
  assertEquals(s.get(['p1'], [], { visibility })[0].entity, entity)
  assertEquals(s.read('.entity.num=1', { visibility })[0].entity, entity)
})

test('a peek is the stored record, the same until a write replaces it', () => {
  let s = shopRam()
  put(s, { entity: { eid: 'p1' }, product: { price: 12 } })
  let held = s.peek('p1')
  assert(s.peek('p1') === held)
  put(s, { entity: { eid: 'p1' }, product: { price: 9 } })
  assertEquals(comp(s.peek('p1'), 'product'), { price: 9 })
  assertEquals(comp(held, 'product'), { price: 12 })
  assertEquals(s.peek('nobody'), undefined)
})

test('a record stored by identity is the same one after a rollback and after its vocabulary grows', () => {
  let id = () => `urn:uuid:${mint()}`
  let text = () => ({ $id: id(), type: 'string' as const })
  let words = {
    $defs: {
      note: { $id: id(), component: true, properties: { say: text() } },
    },
  }
  let s = ram(loadVocab([words]))
  put(s, { entity: { eid: 'n1' }, note: { say: 'one' } })
  let held = s.peek('n1')
  assertEquals(held, { entity: { eid: 'n1' }, note: { say: 'one' } })
  assertThrows(() =>
    s.tx((tx) => {
      tx.patch([{ entity: { eid: 'n1' }, note: { say: 'two' } }])
      throw new Error('refused')
    })
  )
  assert(s.peek('n1') === held)
  let more = { $defs: { pin: { $id: id(), component: true, properties: {} } } }
  assert(s.extend(loadVocab([words, more])))
  assert(s.peek('n1') === held)
  assertEquals(s.read('.note.say=one'), [held])
})

test('a renamed vocabulary reads the rows already held, and queries and writes follow it', () => {
  let [note, say, by] = [mint(), mint(), mint()].map((id) => `urn:uuid:${id}`)
  let words = (comp: string, prop: string) =>
    loadVocab([{
      $defs: {
        [comp]: {
          $id: note,
          component: true,
          properties: {
            [prop]: { $id: say, type: 'string' },
            by: { $id: by, type: 'string' },
          },
        },
      },
    }])
  let s = ram(words('note', 'say'))
  put(s, { entity: { eid: 'n1' }, note: { say: 'one', by: 'ada' } })
  assertEquals(s.read('.note.say=one').length, 1)
  assert(s.reload(words('memo', 'text')))
  assertEquals(s.peek('n1'), {
    entity: { eid: 'n1' },
    memo: { text: 'one', by: 'ada' },
  })
  assertEquals(s.read('.memo.text=one'), [s.peek('n1')!])
  put(s, { entity: { eid: 'n1' }, memo: { text: 'two' } })
  assertEquals(s.read('.memo.text=one'), [])
  assertEquals(comp(s.peek('n1'), 'memo'), { text: 'two', by: 'ada' })
  assert(s.reload(words('note', 'say')))
  assertEquals(comp(s.peek('n1'), 'note'), { say: 'two', by: 'ada' })
})

test('records stored under their labels stay themselves when a word stored by identity joins', () => {
  let text = { type: 'string' as const }
  let words = {
    $defs: {
      note: { component: true, properties: { say: text, by: text } },
    },
  }
  let pin = {
    $defs: {
      pin: {
        $id: `urn:uuid:${mint()}`,
        component: true,
        properties: { at: { $id: `urn:uuid:${mint()}`, ...text } },
      },
    },
  }
  let s = ram(loadVocab([words]))
  put(s, { entity: { eid: 'n1' }, note: { say: 'one', by: 'ada' } })
  let held = s.peek('n1')
  assert(s.extend(loadVocab([words, pin])))
  assert(s.peek('n1') === held)
  put(s, { entity: { eid: 'n1' }, note: { by: null }, pin: { at: 'top' } })
  let both = s.peek('n1')
  assertEquals(both, {
    entity: { eid: 'n1' },
    note: { say: 'one' },
    pin: { at: 'top' },
  })
  assertThrows(() =>
    s.tx((tx) => {
      tx.patch([{ entity: { eid: 'n1' }, pin: null }])
      throw new Error('refused')
    })
  )
  assert(s.peek('n1') === both)
  assertEquals(s.read('.pin.at=top'), [both])
})

test('what one process holds for its connection is not archived', async () => {
  let vocab = loadVocab({
    $defs: {
      cache: {
        component: true,
        sync: 'none',
        durable: 'connection',
        properties: { n: { type: 'number' } },
      },
      pref: {
        component: true,
        sync: 'none',
        properties: { n: { type: 'number' } },
      },
    },
  })
  let s = ram(vocab)
  let g = graph({ storage: s, vocab })
  await g.apply([{ entity: { eid: 'a' }, cache: { n: 1 } }, {
    entity: { eid: 'b' },
    pref: { n: 2 },
  }])
  await g.apply([{ entity: { eid: 'a' }, cache: null }])
  assertEquals(s.trash(), [])
  await g.apply([{ entity: { eid: 'b' }, pref: null }])
  assertEquals(
    s.trash().flatMap((t) => t.bundles.map((b) => comp(b, 'pref'))),
    [
      { n: 2 },
    ],
  )
})

test('a patch touches only the properties it names; null clears one', () => {
  let s = shopRam()
  put(s, { entity: { eid: 'p1' }, product: { price: 12, status: 'live' } })
  put(s, { entity: { eid: 'p1' }, product: { price: 9 } })
  assertEquals(comp(at(s, 'p1'), 'product'), { price: 9, status: 'live' })
  put(s, { entity: { eid: 'p1' }, product: { status: null } })
  assertEquals(comp(at(s, 'p1'), 'product'), { price: 9 })
})

test('a patch that changes nothing keeps the record it found', () => {
  let s = shopRam()
  put(s, { entity: { eid: 'p1' }, doc: { title: 'Mug' }, product: {} })
  let kept = (patch: Partial<Bundle>) => {
    let was = at(s, 'p1')
    put(s, { entity: { eid: 'p1' }, ...patch })
    return at(s, 'p1') === was
  }
  assert(kept({ doc: { title: 'Mug' } }))
  assert(kept({ doc: {}, product: {} }))
  assert(kept({ bookmark: null }))
  assert(!kept({ doc: { title: 'Cup' } }))
  assert(!kept({ bookmark: {} }))
  assert(!kept({ product: null }))
})

test('a null component drops it, the entity survives', () => {
  let s = shopRam()
  put(s, {
    entity: { eid: 'p1' },
    doc: { title: 'Mug' },
    product: { price: 12 },
  })
  put(s, { entity: { eid: 'p1' }, product: null })
  assertEquals(at(s, 'p1').product, undefined)
  assertEquals(comp(at(s, 'p1'), 'doc').title, 'Mug')
})

test('a reference names an entity the batch mints, in any order', () => {
  let s = shopRam()
  let born = put(s, {
    entity: { eid: 'r1' },
    review: { stars: 5, product: 'p1' },
  })
  assertEquals(born.map((e) => e.eid), ['r1', 'p1'])
  // A pointer to nothing: held, and unnumbered until it carries something.
  assertEquals(at(s, 'p1'), { entity: { eid: 'p1' } })
})

test('a removed entity is tombstoned, and takes no patch after', () => {
  let s = shopRam()
  put(s, { entity: { eid: 'p1' }, doc: { title: 'Mug' } })
  s.tx((tx) => tx.remove([{ eid: 'p1' }]))
  assertEquals(at(s, 'p1'), {
    entity: { eid: 'p1', num: 1, prefix: 'D' },
    tombstone: {},
  })
  put(s, {
    entity: { eid: 'p1' },
    product: { price: 1, maker: 'm9' },
    doc: { title: 'back from the dead' },
  })
  assertEquals(at(s, 'p1').doc, undefined)
  assertEquals(at(s, 'm9'), undefined) // nor does it mint what it names
  assertEquals(s.read('.kind=doc'), [])
})

test('a revived entity keeps its identity and takes patches again', () => {
  let s = shopRam()
  put(s, { entity: { eid: 'p1' }, doc: { title: 'Mug' } })
  s.tx((tx) => tx.remove([{ eid: 'p1' }]))
  s.tx((tx) => tx.revive(['p1']))
  assertEquals(at(s, 'p1'), { entity: { eid: 'p1', num: 1, prefix: 'D' } })
  put(s, { entity: { eid: 'p1' }, doc: { title: 'back' } })
  assertEquals(at(s, 'p1'), {
    entity: { eid: 'p1', num: 1, prefix: 'D' },
    doc: { title: 'back' },
  })
})

test('a read is the query grammar, answered from the map', () => {
  let s = shopRam()
  put(
    s,
    { entity: { eid: 'p1' }, doc: { title: 'Mug' }, product: { price: 12 } },
    { entity: { eid: 'p2' }, doc: { title: 'Cup' }, product: { price: 4 } },
    { entity: { eid: 'd1' }, doc: { title: 'Manual' } },
  )
  assertEquals(s.read('.product.price<10').map((b) => b.entity.eid), ['p2'])
  assertEquals(
    s.read('.kind=product&.order=-product.price').map((b) => b.entity.eid),
    [
      'p1',
      'p2',
    ],
  )
  assertEquals(s.rows('.product.price<10'), [{ eid: 'p2' }])
  assertEquals(s.rows('.product.price<10&.count'), [{ value: '', n: 1 }])
})

// A read through the store's indexes selects what a scan of the same bundles
// selects, for every line of the grammar the in-memory evaluator is held to
// (@yaks/match's parity with @yaks/sqlite).
// The fixture's numbers are one per bundle, in write order: one series that
// every component it gives numbers in.
let one = Object.fromEntries(
  corpus.flatMap((b) => Object.keys(b)).filter((c) => c != 'entity')
    .map((c) => [c, 'B']),
)
test('an indexed read answers every query the way a scan does', () => {
  let s = ram(books, { number: one, now: NOW })
  s.tx((tx) => tx.patch(corpus))
  s.tx((tx) => tx.remove([{ eid: DEAD }]))
  let ids = (bs: Bundle[], q: string) => {
    let out = bs.map((b) => b.entity.eid)
    return /\.order=|\.limit=|\.after=/.test(q) ? out : out.sort()
  }
  for (let q of QUERIES) {
    let scan = matcher(q, books, { now: NOW })(bundles)
    assertEquals(ids(s.read(q), q), ids(scan, q), q)
  }
})

test('a read by value follows the value through writes and a rollback', () => {
  let s = shopRam()
  let live = () => s.read('.product.status=live').map((b) => b.entity.eid)
  put(s, { entity: { eid: 'p1' }, product: { status: 'live' } })
  assertEquals(live(), ['p1'])
  put(s, { entity: { eid: 'p2' }, product: { status: 'live' } })
  put(s, { entity: { eid: 'p1' }, product: { status: 'sold' } })
  assertEquals(live(), ['p2'])
  assertThrows(() =>
    s.tx((tx) => {
      tx.patch([{ entity: { eid: 'p1' }, product: { status: 'live' } }])
      tx.patch([{ entity: { eid: 'p2' }, product: null }])
      throw new Error('refused')
    })
  )
  assertEquals(live(), ['p2'])
  s.tx((tx) => tx.remove([{ eid: 'p2' }]))
  assertEquals(live(), [])
  assertEquals(s.read('.product.status=sold').map((b) => b.entity.eid), ['p1'])
})

test('a range of numbers follows each value through writes and a rollback', () => {
  let s = shopRam()
  let cheap = () => s.read('.product.price=0..9').map((b) => b.entity.eid)
  let under = () => s.read('.product.price<=9.5').map((b) => b.entity.eid)
  put(s, { entity: { eid: 'p1' }, product: { price: 5 } })
  put(s, { entity: { eid: 'p2' }, product: { price: 50 } })
  assertEquals(cheap(), ['p1'])
  put(s, { entity: { eid: 'p1' }, product: { price: 9.5 } })
  put(s, { entity: { eid: 'p2' }, product: { price: 7 } })
  assertEquals(cheap(), ['p2'])
  assertEquals(under().sort(), ['p1', 'p2'])
  assertThrows(() =>
    s.tx((tx) => {
      tx.patch([{ entity: { eid: 'p1' }, product: { price: 1 } }])
      tx.patch([{ entity: { eid: 'p2' }, product: { price: null } }])
      throw new Error('refused')
    })
  )
  assertEquals(cheap(), ['p2'])
  s.tx((tx) => tx.remove([{ eid: 'p2' }]))
  assertEquals(cheap(), [])
  assertEquals(under(), ['p1'])
})

test('a throwing transaction leaves the map exactly as it was', () => {
  let s = shopRam()
  put(s, { entity: { eid: 'p1' }, product: { price: 12 } })
  let before = s.read('')
  assertThrows(() =>
    s.tx((tx) => {
      tx.patch([
        { entity: { eid: 'p2' }, product: { price: 1 } },
        { entity: { eid: 'p1' }, product: { price: 99 } },
      ])
      tx.remove([{ eid: 'p1' }])
      throw new Error('refused')
    })
  )
  assertEquals(s.read(''), before)
  // the numbers the rolled-back batch minted are handed out again
  assertEquals(put(s, { entity: { eid: 'p3' }, product: {} }), [{
    eid: 'p3',
    num: 2,
    prefix: 'P',
  }])
})

test('a nested transaction rolls back to where it opened', () => {
  let s = shopRam()
  s.tx((tx) => {
    tx.patch([{ entity: { eid: 'p1' }, doc: { title: 'Mug' } }])
    assertThrows(() =>
      s.tx((inner) => {
        inner.patch([{ entity: { eid: 'p2' }, doc: { title: 'Cup' } }])
        throw new Error('inner')
      })
    )
    return tx
  })
  assert(at(s, 'p1'))
  assertEquals(at(s, 'p2'), undefined)
})

test('an outer rollback undoes what an inner transaction committed', () => {
  let s = shopRam()
  assertThrows(() =>
    s.tx(() => {
      s.tx((inner) => inner.patch([{ entity: { eid: 'p1' }, doc: {} }]))
      throw new Error('outer')
    })
  )
  assertEquals(at(s, 'p1'), undefined)
})

test('a mirror holds only the number it is told, never a guess', () => {
  let s = shopRam({ adopt: true })
  // Until it is told, it has none: a guess could be another entity's number.
  put(s, { entity: { eid: 'p1' }, doc: { title: 'Mug' } })
  assertEquals(at(s, 'p1').entity, { eid: 'p1' })
  put(s, { entity: { eid: 'p1', num: 7 }, doc: { title: 'Mug' } })
  assertEquals(at(s, 'p1').entity.num, 7)
  // An entity reached only by reference has none either.
  put(s, { entity: { eid: 'p2' }, doc: { title: 'Cup' } })
  assertEquals(at(s, 'p2').entity, { eid: 'p2' })
})

test('a map has no schema: install does nothing', () => {
  // and a Store is a Storage — the seam @yaks/graph applies bundles through
  let s: Storage = shopRam()
  assertEquals(s.install(), undefined)
})

test('a mirror adopts an explicit unnumbered spine', () => {
  let s = shopRam({ adopt: true })
  put(s, { entity: { eid: 'blob', num: null }, doc: {} })
  assertEquals(at(s, 'blob').entity, { eid: 'blob' })
  put(s, { entity: { eid: 'blob' }, doc: { title: 'still unnumbered' } })
  assertEquals(at(s, 'blob').entity, { eid: 'blob' })
})

let restored = shopRam()
put(restored, { entity: { eid: 'p1' }, product: { maker: 'm1' } })
restored.tx((tx) => tx.evict(['m1']))
test('a restored reference target keeps the number allocated in its batch', () => {
  let born = put(
    restored,
    { entity: { eid: 'm1' }, doc: { title: 'Maker' } },
    { entity: { eid: 'p1' }, product: { maker: 'm1' } },
  )
  assertEquals(born, [{ eid: 'm1', num: 1, prefix: 'D' }])
  assertEquals(at(restored, 'm1').entity, { eid: 'm1', num: 1, prefix: 'D' })
})

test('physical eviction reserves identity and rolls back with nested transactions', () => {
  let s = shopRam({ adopt: true })
  put(s, { entity: { eid: 'p1', num: 90 }, doc: { title: 'payload' } })
  assertThrows(() =>
    s.tx((tx) => {
      tx.evict(['p1'])
      assertEquals(tx.get(['p1']), [])
      s.tx((inner) =>
        inner.patch([{ entity: { eid: 'p1' }, doc: { title: 'new' } }])
      )
      throw new Error('rollback')
    })
  )
  assertEquals(comp(at(s, 'p1'), 'doc').title, 'payload')
  s.tx((tx) => tx.evict(['p1']))
  assertEquals(at(s, 'p1'), undefined)
  assertEquals(s.read(''), [])
  assertThrows(() =>
    s.tx((tx) => {
      tx.patch([{
        entity: { eid: 'p1', num: 91 },
        doc: { title: 'temporary' },
      }])
      throw new Error('rollback')
    })
  )
  assertEquals(at(s, 'p1'), undefined)
  assertEquals(
    put(s, { entity: { eid: 'p1' }, doc: { title: 'restored' } }),
    [],
  )
  assertEquals(at(s, 'p1').entity.num, 90)
  s.tx((tx) => tx.remove([{ eid: 'p1' }]))
  s.tx((tx) => tx.evict(['p1']))
  put(s, { entity: { eid: 'p1' }, doc: { title: 'cannot revive' } })
  assertEquals(at(s, 'p1').tombstone, {})
})

test('a real delete after payload eviction still makes death permanent', () => {
  let s = shopRam()
  put(s, { entity: { eid: 'p1' }, doc: { title: 'live' } })
  s.tx((tx) => tx.evict(['p1']))
  s.tx((tx) => tx.remove([{ eid: 'p1' }]))
  put(s, { entity: { eid: 'p1' }, doc: { title: 'late snapshot' } })
  assertEquals(at(s, 'p1').tombstone, {})
  assertEquals(at(s, 'p1').entity.num, 1)
})

// A property the vocabulary declares but never stores is answered by the rule
// the store is handed, and refused by name without one.
let lampVocab = loadVocab({
  $defs: {
    lamp: {
      type: 'object',
      component: true,
      properties: {
        watts: { type: 'number' },
        glow: { type: 'string', computed: true },
      },
    },
  },
})

test('a computed property is read through the rule the store is given', () => {
  let vocab = lampVocab
  let lamps = [
    { entity: { eid: 'l1' }, lamp: { watts: 60 } },
    { entity: { eid: 'l2' }, lamp: { watts: 5 } },
  ]
  let lit = ram(vocab, {
    computed: {
      'lamp.glow': (b) => Number(comp(b, 'lamp').watts) > 40 ? 'bright' : 'dim',
    },
  })
  put(lit, ...lamps)
  assertEquals(lit.read('.lamp.glow=bright').map((b) => b.entity.eid), ['l1'])
  let dark = ram(vocab)
  put(dark, ...lamps)
  assertThrows(() => dark.read('.lamp.glow=bright'), Error, 'lamp.glow')
})

// A replica has no rule for what its server derives, so it keeps the value as
// the server sent it; a graph of its own writes derives it, never takes it.
test('a replica keeps the computed values its server sent', () => {
  let sent = [{ entity: { eid: 'l1' }, lamp: { watts: 60, glow: 'bright' } }]
  // A derivation may answer wider than what a client may write.
  let wide = loadVocab({
    $defs: {
      lamp: {
        type: 'object',
        component: true,
        properties: {
          watts: { type: 'number' },
          glow: { type: 'string', enum: ['dim'], computed: true },
        },
      },
    },
  })
  let mirror = graph({ storage: ram(wide, { adopt: true }), vocab: wide })
  mirror.apply(sent, { trusted: true, replica: true })
  assertEquals(comp((mirror.get(['l1']) as Bundle[])[0], 'lamp'), {
    watts: 60,
    glow: 'bright',
  })
  let own = graph({ storage: ram(lampVocab), vocab: lampVocab })
  own.apply(sent)
  assertEquals(comp((own.get(['l1']) as Bundle[])[0], 'lamp'), { watts: 60 })
})

test('status ladders are materialized on get and read, never stored', () => {
  let vocab = loadVocab([{
    $defs: {
      thing: {
        component: true,
        status: { resolved: 'resolved', default: 'open' },
        properties: {},
      },
      resolved: { component: true, properties: {} },
    },
  }])
  let s = ram(vocab)
  s.tx((tx) => tx.patch([{ entity: { eid: 'one' }, thing: {} }]))
  assertEquals(s.get(['one'])[0].thing, { status: 'open' })
  assertEquals(s.read('.thing')[0].thing, { status: 'open' })
  s.tx((tx) => tx.patch([{ entity: { eid: 'one' }, resolved: {} }]))
  assertEquals(s.read('.thing.status=resolved')[0].thing, {
    status: 'resolved',
  })
})
