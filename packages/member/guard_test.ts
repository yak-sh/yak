// The write side: what actually lands, through a guarded `apply()`.

import { equal, test } from '@yaks/testing'
import { assert, assertEquals, assertThrows } from '@std/assert'
import type { Actor, Bundle, Comp, Storage } from '@yaks/graph'
import { graph } from '@yaks/graph'
import { comp } from '../graph/testing.ts'
import { members } from './plugin.ts'
import { club } from './testing.ts'
import { isPromise } from '@yaks/fp'
import { Denied } from './deny.ts'
import { Paced } from './pace.ts'
import type { Floors } from './words.ts'
import { grant, guarded, ids, setMode, store } from './testing.ts'

let browsers = {
  main: '11111111-1111-4111-8111-111111111111',
  other: '22222222-2222-4222-8222-222222222222',
  another: '33333333-3333-4333-8333-333333333333',
  owner: '44444444-4444-4444-8444-444444444444',
}

let sync = (out: Bundle[] | Promise<Bundle[]>): Bundle[] => {
  assert(!isPromise(out), 'apply() went async over a Map')
  return out
}

// One person writing one pick to one thing. `null` is nobody at all.
let writing = (
  s: Storage,
  app: string,
  who: string | null,
  eid = 'pick1',
) =>
  sync(
    guarded(s, app).apply([{
      entity: { eid },
      pick: { title: 'Piranesi' },
      ...(who ? { $actor: { by: who } } : {}),
    }]),
  )

let denied = (fn: () => unknown) => assertThrows(fn, Denied)

test('an owner writes', () => {
  let s = store()
  writing(s, ids.list, ids.dana)
  assertEquals((s.read('.pick') as Bundle[]).length, 1)
})

test('an editor writes, a viewer does not', () => {
  let s = store()
  writing(s, ids.list, ids.raj)
  denied(() => writing(s, ids.list, ids.mo, 'pick2'))
})

test('a stranger is refused on a private thing', () => {
  let s = store()
  setMode(s, ids.list, 'private')
  denied(() => writing(s, ids.list, ids.kim))
  assertEquals((s.read('.pick') as Bundle[]).length, 0)
})

test('a stranger is refused on a public thing too — public is a read', () => {
  let s = store()
  setMode(s, ids.list, 'public')
  denied(() => writing(s, ids.list, ids.kim))
})

test('anyone writes an open thing, as an anonymous actor', () => {
  let s = store()
  setMode(s, ids.list, 'open')
  writing(s, ids.list, ids.kim, 'pick1')
  writing(s, ids.list, null, 'pick2')
  assertEquals((s.read('.pick') as Bundle[]).length, 2)
})

test('a grant admits a non-member to write', () => {
  let s = store()
  setMode(s, ids.notes, 'private')
  denied(() => writing(s, ids.notes, ids.kim))
  grant(s, 'g3', { app: ids.notes, person: ids.kim, access: 'editor' })
  writing(s, ids.notes, ids.kim, 'pick2')
  assertEquals((s.read('.pick') as Bundle[]).length, 1)
})

test('a share link’s bearer writes when the link says editor', () => {
  let s = store()
  setMode(s, ids.notes, 'private')
  grant(s, 'share', { app: ids.notes, token: 'x7v2', access: 'editor' })
  writing(s, ids.notes, 'share')
  assertEquals((s.read('.pick') as Bundle[]).length, 1)
})

test('the refusal names who, what, and what would have been enough', () => {
  let s = store()
  let e = assertThrows(() => writing(s, ids.list, ids.mo)) as Denied
  assertEquals(e.name, 'Denied')
  assertEquals(e.actor, ids.mo)
  assertEquals(e.app, ids.list)
  assertEquals(e.need, 'editor')
})

test('a refused batch lands nothing at all', () => {
  let s = store()
  denied(() =>
    sync(
      guarded(s, ids.list).apply([
        {
          entity: { eid: 'p1' },
          pick: { title: 'One' },
          $actor: { by: ids.mo },
        },
        {
          entity: { eid: 'p2' },
          pick: { title: 'Two' },
          $actor: { by: ids.mo },
        },
      ]),
    )
  )
  assertEquals((s.read('.pick') as Bundle[]).length, 0)
})

test('only an owner writes the roster', () => {
  let s = store()
  let seat = (who: string) =>
    sync(
      guarded(s, ids.list).apply([{
        entity: { eid: 'seat4' },
        member: { space: ids.club, person: ids.kim },
        $actor: { by: who },
      }]),
    )
  // Raj may edit the list; he may not hand out keys.
  denied(() => seat(ids.raj))
  seat(ids.dana)
  assertEquals((s.read('.member') as Bundle[]).length, 4)
})

test('an open thing does not open its own roster', () => {
  let s = store()
  setMode(s, ids.list, 'open')
  // Kim may write picks all day, and may not make herself an owner.
  writing(s, ids.list, ids.kim)
  denied(() =>
    sync(
      guarded(s, ids.list).apply([{
        entity: { eid: 'g9' },
        grant: { app: ids.list, person: ids.kim, access: 'owner' },
        $actor: { by: ids.kim },
      }]),
    )
  )
})

test('an owner may change what the thing says about everyone else', () => {
  let s = store()
  sync(
    guarded(s, ids.list).apply([{
      entity: { eid: ids.list },
      access: { mode: 'private' },
      $actor: { by: ids.dana },
    }]),
  )
  denied(() => writing(s, ids.list, ids.kim))
})

test('an empty batch is nobody’s business', () => {
  let s = store()
  assertEquals(sync(guarded(s, ids.list).apply([])), [])
})

// ---- an open thing: new rows, and your own ---------------------------------

// One batch by one principal, as the guarded graph takes it.
let as = (s: Storage, who: string | Actor | null, b: Bundle, floors?: Floors) =>
  sync(
    guarded(s, ids.list, floors).apply([
      {
        ...b,
        ...(who ? { $actor: typeof who == 'string' ? { by: who } : who } : {}),
      },
    ]),
  )

let opened = () => {
  let s = store()
  setMode(s, ids.list, 'open')
  as(s, ids.dana, { entity: { eid: 'mine' }, pick: { title: 'Dana’s' } })
  return s
}

let titleOf = (s: Storage, eid: string) =>
  ((s.get([eid]) as Bundle[])[0]?.pick as { title?: string })
    ?.title

test('a visitor adds to an open thing and changes nobody else’s row', () => {
  let s = opened()
  for (let who of [null, ids.kim, ids.mo]) {
    denied(() => as(s, who, { entity: { eid: 'mine' }, pick: { title: 'x' } }))
    denied(() => as(s, who, { entity: { eid: 'mine' }, pick: null }))
    denied(() => as(s, who, { entity: { eid: 'mine' }, $delete: true }))
  }
  assertEquals(titleOf(s, 'mine'), 'Dana’s')
  as(s, null, { entity: { eid: 'theirs' }, pick: { title: 'Hi' } })
  assertEquals(titleOf(s, 'theirs'), 'Hi')
})

let authored = (actor: Actor | null, b: Bundle) => ({
  ...b,
  ...(actor ? { $actor: actor } : {}),
})

// A store whose visitors keep a pick only inside a pick of their own, made once
// as the file's other stores are, with a row of Kim's and one inside it.
let within = graph({
  storage: opened(),
  vocab: club,
  plugins: [
    members({
      app: ids.list,
      space: ids.club,
      vocab: club,
      within: { pick: 'by' },
    }),
  ],
})
let put = (who: string | null, ...b: Bundle[]) =>
  sync(within.apply(b.map((x) => authored(who ? { by: who } : null, x))))
let inside = (eid: string, by: string) => ({ entity: { eid }, pick: { by } })
put(
  ids.kim,
  { entity: { eid: 'kims2' }, pick: { title: 'K' } },
  inside('k3', 'kims2'),
)

test('a visitor puts a kept row inside a row of their own made in the same batch', () => {
  put(
    ids.kim,
    { entity: { eid: 'kims' }, pick: { title: 'K' } },
    inside('k1', 'kims'),
  )
})

test('a visitor puts a kept row inside a row of their own made before', () => {
  put(ids.kim, inside('k2', 'kims2'))
})

test('a member puts a kept row inside anyone’s row', () => {
  put(ids.dana, inside('d1', 'kims2'))
})

test('a visitor puts a kept row nowhere else, nor moves one there', () => {
  for (let who of [null, ids.kim]) denied(() => put(who, inside('in', 'mine')))
  denied(() => put(ids.kim, inside('k3', 'mine')))
})

// A store whose visitors ask once a second: a pick asks in the space it names,
// unless it is also a person.
let asks = () => {
  let time = 0, storage = opened()
  let g = graph({
    storage,
    vocab: club,
    plugins: [
      members({
        app: ids.list,
        space: ids.club,
        vocab: club,
        asking: { comp: 'pick', within: 'by', unless: 'person', pace: 1000 },
        now: () => time,
      }),
    ],
  })
  return (at: number, actor: Actor, ...b: Bundle[]) => {
    time = at
    return sync(g.apply(b.map((x) => authored(actor, x))))
  }
}
let guest = { via: browsers.main }
let quiet = (eid: string, by: string) => ({ ...inside(eid, by), person: {} })
let tooSoon = (fn: () => unknown) => assertThrows(fn, Paced) as Paced

test('a visitor asks once a pace, whichever rows they ask in', () => {
  let at = asks()
  at(0, guest, inside('a', ids.raj))
  assertEquals(tooSoon(() => at(400, guest, inside('b', ids.mo))).wait, 600)
  at(400, { via: browsers.owner }, inside('c', ids.mo))
  at(1000, guest, inside('b', ids.mo))
})

test('a visitor asks in one place a batch', () => {
  let at = asks()
  tooSoon(() => at(0, guest, inside('a', ids.raj), inside('b', ids.mo)))
})

test('a row that asks nothing is free until it asks', () => {
  let at = asks()
  at(0, guest, inside('a', ids.raj))
  at(1, guest, quiet('b', ids.raj), quiet('c', ids.mo))
  tooSoon(() => at(2, guest, { entity: { eid: 'b' }, person: null }))
})

test('deleting the row that keeps the clock buys no asks', () => {
  let at = asks()
  at(0, guest, inside('a', ids.raj))
  try {
    at(1, guest, { entity: { eid: browsers.main }, $delete: true })
  } catch (e) {
    assert(e instanceof Denied)
  }
  tooSoon(() => at(2, guest, inside('b', ids.mo)))
})

test('a member asks as often as they like', () => {
  let at = asks()
  at(0, { by: ids.dana }, inside('a', ids.raj), inside('b', ids.mo))
  at(1, { by: ids.dana }, inside('c', ids.raj))
})

let visitorStore = opened()
let visitorGraph = guarded(visitorStore, ids.list)
visitorGraph.apply([authored({ by: ids.kim }, {
  entity: { eid: 'kims' },
  pick: { title: 'One' },
})])
test('a signed-in visitor changes and deletes what they wrote', () => {
  let s = visitorStore
  visitorGraph.apply([
    authored({ by: ids.kim }, {
      entity: { eid: 'kims' },
      pick: { title: 'Two' },
    }),
  ])
  assertEquals(titleOf(s, 'kims'), 'Two')
  denied(() => visitorGraph.admit([{ entity: { eid: 'kims' }, $delete: true }]))
})

let deletionStore = opened()
let deletionGraph = guarded(deletionStore, ids.list)
deletionGraph.apply([authored({ by: ids.kim }, {
  entity: { eid: 'kims' },
  pick: { title: 'Two' },
})])
test('a signed-in visitor deletes the row they wrote', () => {
  let s = deletionStore
  deletionGraph.apply([
    authored({ by: ids.kim }, { entity: { eid: 'kims' }, $delete: true }),
  ])
  assertEquals(titleOf(s, 'kims'), undefined)
})

test('an anonymous row is nobody’s, and saying it again is no change', () => {
  let s = opened()
  as(s, null, { entity: { eid: 'anon' }, pick: { title: 'Hi' } })
  as(s, null, { entity: { eid: 'anon' }, pick: { title: 'Hi' } })
  denied(() => as(s, null, { entity: { eid: 'anon' }, pick: { title: 'Yo' } }))
})

test('a guest changes and deletes only rows made through its via', () => {
  let s = opened()
  let guest = { via: browsers.main }
  as(s, guest, { entity: { eid: 'guest' }, pick: { title: 'One' } })
  as(s, guest, { entity: { eid: 'guest' }, pick: { title: 'Two' } })
  assertEquals(titleOf(s, 'guest'), 'Two')
  let row = (s.read('.entity.eid=guest') as Bundle[])[0]
  for (let name of ['created', 'updated']) {
    let stamp = row[name] as Comp
    assertEquals(stamp?.by, undefined)
    assertEquals(stamp?.via, guest.via)
  }
  for (
    let other of [null, { via: browsers.other }, {
      by: browsers.main,
    }]
  ) {
    denied(() =>
      as(s, other, { entity: { eid: 'guest' }, pick: { title: 'x' } })
    )
    denied(() => as(s, other, { entity: { eid: 'guest' }, pick: null }))
    denied(() => as(s, other, { entity: { eid: 'guest' }, $delete: true }))
  }
  as(s, guest, { entity: { eid: 'guest' }, pick: null })
  assertEquals(titleOf(s, 'guest'), undefined)
  as(s, guest, { entity: { eid: 'guest' }, $delete: true })
  assertEquals(s.read('.entity.eid=guest'), [])
  assertEquals(
    as(s, { via: browsers.other }, {
      entity: { eid: 'guest' },
      $delete: true,
    }),
    [],
  )
  assertEquals(
    as(s, { via: browsers.other }, {
      entity: { eid: 'guest' },
    }),
    [],
  )
  assert((s.get(['guest']) as Bundle[])[0].tombstone)
  denied(() =>
    as(s, { via: browsers.other }, {
      entity: { eid: 'guest' },
      pick: { title: 'revived' },
    })
  )
})

let signedStore = opened()
let signedGraph = guarded(signedStore, ids.list)
signedGraph.apply([
  authored({ by: ids.kim, via: browsers.main }, {
    entity: { eid: 'signed' },
    pick: { title: 'One' },
  }),
])
test('a signed-in row belongs to its by even when a guest has its via', () => {
  let s = signedStore
  let other = { via: browsers.main }
  denied(() =>
    signedGraph.admit([
      authored(other, { entity: { eid: 'signed' }, pick: { title: 'x' } }),
    ])
  )
  denied(() =>
    signedGraph.admit([
      authored(other, { entity: { eid: 'signed' }, $delete: true }),
    ])
  )
  signedGraph.apply([
    authored({ by: ids.kim, via: browsers.another }, {
      entity: { eid: 'signed' },
      pick: { title: 'Two' },
    }),
  ])
  assertEquals(titleOf(s, 'signed'), 'Two')
})

test('another signed-in person gains no ownership from a row’s via', () => {
  let other = { by: ids.mo, via: browsers.main }
  for (let change of [{ pick: { title: 'x' } }, { $delete: true }]) {
    denied(() =>
      signedGraph.admit([
        authored(other, { entity: { eid: 'signed' }, ...change }),
      ])
    )
  }
})

test('a guest via supplies no person identity or permission', () => {
  let s = opened()
  let guest = { via: ids.dana }
  denied(() =>
    as(s, guest, {
      entity: { eid: ids.dana },
      person: { name: 'Someone else' },
    })
  )
  denied(() =>
    as(s, guest, {
      entity: { eid: 'seat' },
      member: { space: ids.club, person: ids.kim, role: 'owner' },
    })
  )
  denied(() =>
    as(s, guest, {
      entity: { eid: 'chat' },
      line: { text: 'Requires a person' },
    })
  )
  setMode(s, ids.list, 'private')
  denied(() =>
    as(s, guest, { entity: { eid: 'private' }, pick: { title: 'x' } })
  )
})

test('an editor changes anyone’s row on an open thing', () => {
  let s = opened()
  as(s, ids.raj, { entity: { eid: 'mine' }, pick: { title: 'Raj’s' } })
  assertEquals(titleOf(s, 'mine'), 'Raj’s')
})

test('a floor holds whatever the mode', () => {
  let s = opened()
  let row = { entity: { eid: 'p' }, pick: { title: 'priced' } }
  let floors: Floors = { pick: 'editor' }
  denied(() => as(s, null, row, floors))
  denied(() => as(s, ids.mo, row, floors))
  as(s, ids.raj, row, floors)
  let e = assertThrows(() =>
    as(s, ids.raj, { ...row, pick: { title: 'x' } }, { pick: 'owner' })
  ) as Denied
  assertEquals(e.need, 'owner')
})

// ---- a component's own floor and pace --------------------------------------

let HOUR = 3_600_000
let line = (eid: string, text = eid) => ({ entity: { eid }, line: { text } })
let paced = (fn: () => unknown) => assertThrows(fn, Paced) as Paced

test('a declared floor of person is anyone signed in', () => {
  let s = opened()
  let e = assertThrows(() => as(s, null, line('l1'))) as Denied
  assertEquals([e.need, e.comp], ['person', 'line'])
  denied(() => as(s, { via: browsers.main }, line('l1')))
  as(s, ids.kim, line('l1'))
  assertEquals((s.read('.line') as Bundle[]).length, 1)
})

test('a writer paces each entity separately, including an owner', () => {
  let s = opened()
  let kim = { by: ids.kim, via: browsers.main }
  as(s, kim, line('l1'))
  as(s, kim, line('l2'))
  let e = paced(() => as(s, kim, line('l1', 'edited')))
  assertEquals([e.actor, e.entity, e.comp, e.pace], [
    browsers.main,
    'l1',
    'line',
    HOUR,
  ])
  assert(e.wait > HOUR - 60_000 && e.wait <= HOUR, `${e.wait}`)
  as(s, kim, line('l1'))
  let owner = { by: ids.dana, via: browsers.owner }
  as(s, owner, line('l3'))
  as(s, owner, line('l4'))
  paced(() => as(s, owner, line('l3', 'edited')))
  assertEquals((s.read('.line') as Bundle[]).length, 4)
})

let batching = opened()
test('one batch writes distinct paced entities', () => {
  let s = batching
  sync(
    guarded(s, ids.list).apply([line('l1'), line('l2')].map((b) => ({
      ...b,
      $actor: { by: ids.raj, via: browsers.main },
    }))),
  )
  assertEquals((s.read('.line') as Bundle[]).length, 2)
})

test('a paced refusal rolls back all values and clocks in its batch', () => {
  let s = opened()
  let actor = { by: ids.raj, via: browsers.main }
  as(s, actor, line('l1'))
  paced(() =>
    sync(
      guarded(s, ids.list).apply([
        { ...line('l2'), $actor: actor },
        { ...line('l1', 'edited'), $actor: actor },
      ]),
    )
  )
  assertEquals((s.read('.line') as Bundle[]).length, 1)
  as(s, actor, line('l2'))
})

test('vouched standing governs both writes and admission without reviving old grants', () => {
  let s = store()
  let level: 'editor' | null | undefined = 'editor'
  let g = graph({
    storage: s,
    vocab: club,
    plugins: [members({
      app: ids.notes,
      space: ids.club,
      vocab: club,
      level: () => level,
    })],
  })
  let b = {
    entity: { eid: 'vouched' },
    pick: { title: 'Piranesi' },
    $actor: { by: ids.kim },
  }
  equal(sync(g.admit([b]))[0].pick, b.pick)
  equal(s.get(['vouched']), [])
  g.apply([b])
  grant(s, 'stale', { app: ids.notes, person: ids.kim, access: 'owner' })
  level = null
  for (let write of [g.admit, g.apply]) denied(() => write([b]))
  level = undefined
  g.admit([b])
})

test('one author can write through instruments with different authority', () => {
  let s = store()
  let g = graph({
    storage: s,
    vocab: club,
    plugins: [members({
      app: ids.notes,
      vocab: club,
      level: (_who, writer) =>
        writer.via == browsers.owner ? 'owner' : 'viewer',
    })],
  })
  let b = (via: string): Bundle => ({
    entity: { eid: 'delegated' },
    pick: { title: 'Piranesi' },
    $actor: { by: ids.club, via },
  })
  equal(comp(sync(g.apply([b(browsers.owner)]))[0], 'created').by, ids.club)
  for (let write of [g.admit, g.apply]) {
    denied(() => write([b(browsers.other)]))
  }
})
