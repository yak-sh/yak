// Who a shared app's or skill's install count counts (T-131912, T-5338): one
// a space, never its maker, and never a copy in the trash, a space in the
// trash, or a test space such as our own checks'.
import { type Row } from '@yaks/platform/directory-row'
import { equal, test } from '@yaks/testing'
import { type Bundle, graph, type Storage } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { ram } from '@yaks/ram'
import {
  directoryComputed,
  directoryDerived,
} from '@yaks/directory/directory-derived'
import { stepping } from '../../packages/sqlite/testing.ts'
import { platformVocab } from './vocab.ts'
import { directoryRows, installOf } from './directory.ts'

let vocab = platformVocab()
let sqlite = () => {
  let store = storage(stepping().driver, vocab, { derived: directoryDerived })
  store.install()
  return store
}
// The directory's own store, and the in-memory one tests stand in its place
// (directory-rows-probe.ts), answer alike.
let stores: Record<string, () => Storage> = {
  sqlite,
  ram: () => ram(vocab, { computed: directoryComputed }),
}
let directory = async (store: Storage, rows: Bundle[]) => {
  let g = graph({ storage: store, vocab })
  for (let b of rows) await g.apply([b], { trusted: true })
  return directoryRows({
    query: async (q) =>
      (await g.read(q) as Row[]).map((row) => ({
        ...row,
        policy: { revision: 0 },
      })),
    apply: () => Promise.resolve([]),
  })
}

let TRASHED = { trashed: { at: '2026-12-01' } }
let space = (eid: string, trashed = false) => ({
  entity: { eid },
  space: { slug: eid, store: eid },
  ...trashed ? TRASHED : {},
})
let person = (eid: string, address: string) => ({
  entity: { eid },
  person: {},
  email: { address },
})
let seat = (space: string, person: string) => ({
  entity: { eid: `${space}-${person}` },
  member: { space, person, role: 'owner' },
})
let app = (eid: string, space: string, of?: string, trashed = false) => ({
  entity: { eid },
  app: { space, slug: eid, access: 'public', version: 1, store: eid },
  ...of ? { installed: { of } } : {},
  ...trashed ? TRASHED : {},
})

let rows = [
  person('ann', 'ann@example.com'),
  person('bot', `checks@bot.yak.sh`),
  ...['maker', 'ann', 'twice', 'binned', 'tossed', 'old', 'checks'].map((s) =>
    space(s)
  ),
  space('gone', true),
  seat('ann', 'ann'),
  seat('checks', 'bot'),
  app('shared', 'maker'),
  { entity: { eid: 'skill' }, doc: { title: 'A shared skill' } },
  app('own', 'maker', 'shared'),
  app('ann-copy', 'ann', 'shared'),
  installOf('shared', 'ann'),
  app('twice-1', 'twice', 'shared'),
  app('twice-2', 'twice', 'shared'),
  installOf('shared', 'twice'),
  app('binned-copy', 'binned', 'shared', true),
  installOf('shared', 'binned'),
  installOf('shared', 'tossed'),
  app('old-copy', 'old', 'shared'),
  app('checks-copy', 'checks', 'shared'),
  installOf('shared', 'checks'),
  app('gone-copy', 'gone', 'shared'),
  installOf('shared', 'gone'),
  installOf('skill', 'ann'),
  installOf('skill', 'checks'),
  installOf('skill', 'gone'),
] as Row[] as Bundle[]

for (let [name, store] of Object.entries(stores)) {
  let dir = await directory(store(), rows)
  let installers = async (of: string) =>
    [...(await dir.installers([{ of, maker: 'maker' }])).get(of) ?? []].sort()

  test(`an app's installers are the counting spaces holding a copy outside the trash (${name})`, async () => {
    equal(await installers('shared'), ['ann', 'old', 'twice'])
  })

  test(`a skill's installers are the counting spaces with an install row (${name})`, async () => {
    equal(await installers('skill'), ['ann'])
  })

  test(`the uptake counts each installer once (${name})`, async () => {
    equal((await dir.uptake('shared', 'maker')).installs, 3)
  })
}
