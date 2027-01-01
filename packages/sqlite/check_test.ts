// A file is checked on a connection of its own in a Worker, so a check that
// reads gigabytes never holds its caller's thread.

import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { graph } from '@yaks/graph'
import { type Driver, insert } from '@yaks/sql'
import { loadVocab } from '@yaks/vocab'
import { checks, look } from './check.ts'
import { checkFile } from './check-thread.ts'
import { open } from './db.ts'
import { storage } from './mod.ts'

let vocab = loadVocab([{
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
    doc: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
  },
}])

// A file with one orphaned row, and the pragmas its own connection is asked.
let filed = async (orphan = true) => {
  let dir = Deno.makeTempDirSync({ prefix: 'yak-check-' })
  let path = `${dir}/graph.db`
  let db = open(path)
  let store = storage(db, vocab)
  store.install()
  await graph({ storage: store, vocab }).apply([{
    entity: { eid: 'a' },
    doc: { title: 'A' },
  }])
  if (orphan) {
    db.query({ t: 'pragma', name: 'foreign_keys', value: 'off' })
    db.query(insert('doc', { entity: 99999, title: 'ghost' }))
    db.query({ t: 'pragma', name: 'foreign_keys', value: 'on' })
  }
  let here: string[] = []
  let watched: Driver = Object.assign(Object.create(db), {
    query: (...args: Parameters<Driver['query']>) => {
      if (args[0].t == 'pragma') here.push(args[0].name)
      return db.query(...args)
    },
  })
  return {
    path,
    db,
    watched,
    here,
    [Symbol.dispose]: () => {
      db.close()
      Deno.removeSync(dir, { recursive: true })
    },
  }
}

test('a file is checked in a Worker, as it would be checked here', async () => {
  using f = await filed()
  let bound = checks(f.watched)
  let found = await bound.storage()
  equal(found.map((x) => x.level), ['fail'])
  equal(found, look(f.db, { check: 'storage' }))
  equal(
    await bound.archetypes(3),
    look(f.db, { check: 'archetypes', sample: 3 }),
  )
  equal(f.here.filter((name) => name.endsWith('_check')), [])
})

test('a check stopped while it runs fails rather than answering clean', async () => {
  using f = await filed()
  let stop = new AbortController()
  let checking = checks(f.db).storage(stop.signal)
  stop.abort(new Error('stopped'))
  await assertRejects(() => checking, Error, 'stopped')
})

test('stopping one file check does not stop another or change which file is read', async () => {
  using broken = await filed()
  using clean = await filed(false)
  let stop = new AbortController()
  let checking = checkFile(clean.path, { check: 'storage' }, stop.signal)
  let other = checkFile(broken.path, { check: 'storage' })
  stop.abort(new Error('stopped'))
  await assertRejects(() => checking, Error, 'stopped')
  equal(await other, look(broken.db, { check: 'storage' }))
  equal(await checks(clean.db).storage(), [])
})
