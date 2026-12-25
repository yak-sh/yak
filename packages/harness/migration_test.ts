import { clock, test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { open as opened } from '@yaks/sqlite/db'
import {
  add,
  MigrationPending,
  migrations,
  migrationSchema,
  objects,
} from '@yaks/sqlite'
import { line } from '@yaks/query'
import type { Comp } from '@yaks/graph'
import { compose } from '@yaks/cli/host'
import type { Facets, Load, MigrationMonitor } from '@yaks/host'
import { local } from './local.ts'
import { harness } from './testing.ts'
import { memory } from './memory.ts'

// A monitor in memory: what @yaks/sqlite's migration control answers, set by the
// case.
let monitor = () => {
  let at: ReturnType<MigrationMonitor['read']>
  let m = {
    reads: 0,
    ready: () => 0,
    read: () => {
      m.reads++
      return at
    },
    announce: () => {
      at = {
        generation: 1,
        migration: 'next-schema',
        state: 'pending',
        announced: 0,
        notBefore: 0,
        finished: null,
        error: null,
      }
    },
  }
  return m
}

test('closing the agent stops its migration monitor', async () => {
  const time = clock()
  const migrations = monitor()
  const a = await local({ h: { ...memory(), migrations }, clock: time })
  try {
    await time.advance(1000)
    assertEquals(migrations.reads, 1)
    await a.close()
    await time.advance(10_000)
    assertEquals(migrations.reads, 1)
  } finally {
    await a.close()
  }
})

const pendingDir = Deno.makeTempDirSync()
const pendingPath = pendingDir + '/test.db'
const pendingSql = opened(pendingPath)
add(pendingSql, migrationSchema())
migrations(pendingSql).announce('new-schema', 0)

test('pending migration refuses harness startup before installing domain tables', async () => {
  const path = pendingPath
  const sql = pendingSql
  try {
    const config = { db: path, plugins: ['broken'] }
    await assertRejects(
      () =>
        compose(config, ['graph'], () => {
          throw new Error('broken plugin import')
        }),
      MigrationPending,
    )
    let made = false
    const factories = {
      derived: () => {
        made = true
        return {}
      },
    }
    const load: Load = <F extends keyof Facets>(_: string, name: F) =>
      Promise.resolve((name == 'vocab' ? factories : null) as Facets[F] | null)
    await assertRejects(
      () => compose(config, ['graph'], load),
      MigrationPending,
    )
    assertEquals(made, false)
    await assertRejects(() => harness(path), MigrationPending)
    assertEquals(objects(sql, { name: 'entity' }), [])
    assertEquals(objects(sql, { name: 'blob_text' }), [])
    const control = migrations(sql)
    control.acknowledge(control.read()!.generation)
    const loading: Load = (_, name) => {
      if (name == 'graph') control.announce('next-schema', 0)
      return Promise.resolve(null)
    }
    await assertRejects(
      () => compose(config, ['graph'], loading),
      MigrationPending,
    )
    assertEquals(objects(sql, { name: 'entity' }), [])
    assertEquals(objects(sql, { name: 'blob_text' }), [])
  } finally {
    sql.close()
    Deno.removeSync(pendingDir, { recursive: true })
  }
})

test('migration observation stops admission but drains current model before database close', async () => {
  const time = clock()
  const migrations = monitor()
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let closed = false
  const h = { ...memory(), migrations, close: () => void (closed = true) }
  const a = await local({
    h,
    clock: time,
    model: async () => {
      started.resolve()
      await release.promise
      return {
        id: 'done',
        model: 'fake',
        items: [{ kind: 'assistant', text: 'finished' }],
      }
    },
  })
  try {
    const id = await a.start('work')
    await started.promise
    migrations.announce()
    await time.advance(1000)
    await assertRejects(() => a.sessions(), MigrationPending)
    assertEquals(closed, false)
    await assertRejects(() => a.send(id, 'must not admit'), MigrationPending)
    release.resolve()
    await a.close()
    assertEquals(closed, true)
    const replies = await h.g.read(line`.entry.session=${id}&.output&?content`)
    assertEquals(replies.map((b) => (b.content as Comp).body), ['finished'])
  } finally {
    release.resolve()
    await a.close()
  }
})
