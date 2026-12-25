// A read-only host answers and refuses every write. Installation is explicit
// and never part of it.
import { equal, test, throws } from '@yaks/testing'
import type { GraphFacet, Load } from '@yaks/host'
import { compose, type Config, facet } from './host.ts'
import { passing } from './local.ts'
import { open } from '@yaks/sqlite/db'
import { col, select, table } from '@yaks/sql'

let schemaRows = select({
  cols: [col('name'), col('sql')],
  from: table('sqlite_schema'),
  order: [col('name')],
})
let eid = '12345678-1234-1234-1234-123456789abc'
let patch = [{ entity: { eid }, doc: { title: 'attempted' } }]

// The write hooks a kernel graph ran, for a read-only one to leave empty.
let prepared: string[] = []
let loading: Load = async (plugin, name) => {
  let loaded = await facet(plugin, name)
  if (plugin != '@yaks/kernel' || name != 'graph') return loaded
  let original = loaded as GraphFacet | null
  let graph: GraphFacet = {
    ...original,
    plugins: (host, options) => [
      ...original?.plugins?.(host, options) ?? [],
      {
        name: 'external preparation',
        hooks: Object.fromEntries(
          ['normalize', 'prepare'].map((phase) => [
            phase,
            (bundles: import('@yaks/graph').Bundle[]) => {
              prepared.push(phase)
              return bundles
            },
          ]),
        ),
      },
    ],
  }
  return graph as NonNullable<typeof loaded>
}

// One store, written and then opened again to be read.
let stored = async (plugins: Config['plugins'], load: Load = facet) => {
  let db = open(':memory:')
  let config = { db: ':memory:', duties: false, plugins }
  let writer = await compose(config, ['graph', 'effects'], facet, {
    db,
    process: false,
  })
  await writer.graph.apply([{ entity: { eid }, doc: { title: 'kept' } }])
  let kept = await writer.graph.get([eid], ['doc'])
  await writer.close()
  // An index gone missing stays gone: a reader installs nothing.
  db.query({ t: 'drop', kind: 'index', name: 'doc_title', ifExists: true })
  let schema = db.query(schemaRows)
  let reader = await compose(config, ['graph', 'effects'], load, {
    db,
    process: false,
    readOnly: true,
  })
  return { db, reader, kept, schema }
}

let plain = await stored([
  '@yaks/kernel',
  '@yaks/doc',
  '@yaks/archetype',
  '@yaks/id',
  '@yaks/journal',
  '@yaks/tools',
  '@yaks/effects',
  '@yaks/process',
  '@yaks/embedding',
], loading)

test('a read-only host reads, refuses every write and runs no write hook', async () => {
  let { db, reader, kept, schema } = plain
  try {
    await throws(() => reader.graph.apply(patch))
    await throws(() => reader.graph.apply(patch, { check: true }))
    await throws(() => reader.graph.admit(patch))
    await throws(() => reader.graph.install())
    await throws(() => reader.storage.install())
    await throws(() =>
      reader.storage.tx(() => prepared.push('storage callback'))
    )
    await throws(() =>
      reader.storage.tx((tx) => {
        prepared.push('prune callback')
        tx.prune?.(['orphan'])
      })
    )
    equal(prepared, [])
    equal(await reader.graph.get([eid], ['doc']), kept)
    let statements = reader.storage.statements
    equal(statements.query(schemaRows), schema)
    equal(await statements.atomic(() => statements.query(schemaRows)), schema)
  } finally {
    await reader.close()
    db.close()
  }
})

let versioned = await stored([
  '@yaks/kernel',
  '@yaks/doc',
  { use: '@yaks/journal', with: { versions: true } },
  '@yaks/effects',
])

test('a read-only host opens a graph that runs its effects where they are committed', async () => {
  let { db, reader, kept } = versioned
  try {
    equal(await reader.graph.get([eid], ['doc']), kept)
  } finally {
    await reader.close()
    db.close()
  }
})

test('a command that only reads opens its graph to read, whatever duties it could run', () => {
  let file = { db: '/graph.db', plugins: [] }
  let opens = (readOnly: boolean, duties: boolean, web = false) =>
    passing(file, { readOnly, duties, web })
  equal([
    opens(true, true),
    opens(true, false, true),
    opens(false, false),
    opens(false, true),
    opens(false, false, true),
    passing({ db: ':memory:', plugins: [] }, {
      readOnly: true,
      duties: true,
      web: false,
    }),
  ], [
    { readOnly: true },
    { readOnly: true },
    { readOnly: false },
    null,
    null,
    { readOnly: false },
  ])
})
