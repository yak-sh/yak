import type { Comp } from '@yaks/graph'
// A night restored to a directory on this machine, and read back from it.
import { addressed } from '@yaks/blob/pin'
import { driver } from '@yaks/durable-object/sql'
import { line } from '@yaks/query'
import { open } from '@yaks/sqlite/db'
import { cleanup, equal, ok, test, throws } from '@yaks/testing'
import { directoryDerived } from './directory-derived.ts'
import { graphAt, identity, recoveryWorld } from './night_fixture_test.ts'
import { checkRestored } from './restore-check.ts'
import { bucketIn, diskPlatform, type Record } from './restore-disk.ts'
import { localWorkspace, type Words } from './restore-local.ts'
import { type Found, restoreNight } from './restore-run.ts'
import { gitVocab, vocab } from './restore_fixture_test.ts'

let commit = 'c'.repeat(40)
let words: Words = ({ kind }) => ({
  vocab: kind === 'git' ? gitVocab : vocab,
  options: { derived: directoryDerived },
})
let night = async (refused?: string, legacyOperator = false) => {
  let w = await recoveryWorld(refused, legacyOperator)
  w.host.commit = () => Promise.resolve(commit)
  await graphAt(driver(w.directory)).apply([{
    entity: { eid: 'run' },
    effect: {
      handler: 'mail_post',
      target: 'notes',
      state: 'pending',
      kind: 'created',
      attempts: 0,
      at: '2026-03-01T00:00:00Z',
    },
  }], { trusted: true })
  await w.night()
  await w.exclude()
  let parent = await Deno.makeTempDir({ prefix: 'restore-disk-' })
  let path = `${parent}/night`
  let rejected: string[] = [], shown: Found[] = []
  return {
    ...w,
    parent,
    path,
    rejected,
    shown,
    restore: (agree = true) =>
      restoreNight({
        options: w.recovery(),
        identity,
        commit,
        through: w.host.clock!.now!(),
        target: () =>
          diskPlatform({
            path,
            origin: (slug) => `https://${slug}.example.test`,
            now: w.host.clock!.now,
          }),
        workspace: (target) => localWorkspace(target, words, parent),
        agree: (found) => (shown.push(found), Promise.resolve(agree)),
        rejected: (_root, error) => rejected.push(String(error)),
      }),
    async [Symbol.asyncDispose]() {
      w[Symbol.dispose]()
      await Deno.remove(parent, { recursive: true })
    },
  }
}
let names = (path: string) => [...Deno.readDirSync(path)].map((e) => e.name)
// Every byte on the disk, to look for what should not be there.
let every = (path: string): string =>
  [...Deno.readDirSync(path)].map((e) =>
    e.isDirectory
      ? every(`${path}/${e.name}`)
      : new TextDecoder('latin1').decode(Deno.readFileSync(`${path}/${e.name}`))
  ).join('\n')

let whole = await night('space')
cleanup(() => whole[Symbol.asyncDispose]())
let found = await whole.restore()
let record: Record = JSON.parse(
  await Deno.readTextFile(`${whole.path}/restore.json`),
)

test('a night is left in a directory where everything reads back', async () => {
  equal(whole.rejected, [])
  let { entities, bytes, files, ...rest } = await checkRestored(
    whole.path,
    words,
    identity,
  )
  equal(rest, { stores: 3, workbenches: 1, credentials: 1, failed: [] })
  ok(entities > 0 && bytes > 0 && files > 0)
  equal(names(whole.parent), ['night'])
  let { bucket, close } = bucketIn(
    whole.path,
    'blobs',
    (at) => open(at, { readOnly: true }),
  )
  let photo = await bucket.get('sha/photo')
  equal(await new Response(photo!.body).text(), 'a photo')
  equal((await bucket.list({ prefix: '.restore/' })).objects, [])
  equal(await bucket.head(addressed(whole.goneSha)), null)
  close()
})

test('a cold Operator with the old entity table reads after restore', async () => {
  await using legacy = await night(undefined, true)
  ok(await legacy.restore())
  let legacyRecord: Record = JSON.parse(
    await Deno.readTextFile(`${legacy.path}/restore.json`),
  )
  equal((await checkRestored(legacy.path, words, identity)).failed, [])
  let operator = legacyRecord.stores.find(({ kind }) => kind === 'operator')!
  let sql = open(`${legacy.path}/${operator.file}`, { readOnly: true })
  try {
    equal(
      ((await graphAt(sql).get(['operator-note']))[0]?.doc as Comp)?.title,
      'kept turn',
    )
  } finally {
    sql.close()
  }
})

test('what the night lacked and owed is named, and nothing owed is left to run', async () => {
  let missing = [{ name: 'operator space', reason: 'too little room' }]
  equal([found!.missing, record.missing], [missing, missing])
  equal(
    record.owed.map(({ store, runs }) => [store.kind, runs.map((r) => r.what)]),
    [['directory', ['mail_post']]],
  )
  equal([record.commit, record.format], [commit, 1])
  let { file } = record.stores.find(({ kind }) => kind == 'directory')!
  let sql = open(`${whole.path}/${file}`, { readOnly: true })
  let pending = await graphAt(sql).read(line`.effect.state=pending`)
  sql.close()
  equal(pending, [])
})

test('nothing erased or unsealed is in the directory, and only its owner can read it', () => {
  let held = every(whole.path)
  ok(held.includes('a photo'))
  for (
    let gone of [
      'erased file',
      'erased call',
      'gone secret',
      'gone handle',
      'kept secret',
      whole.vaultKey,
    ]
  ) equal([gone, held.includes(gone)], [gone, false])
  let mode = (name: string) =>
    Deno.statSync(`${whole.path}/${name}`).mode! & 0o777
  equal(mode(''), 0o700)
  for (let name of ['vault.json', 'worker-keys.age', record.stores[0].file]) {
    equal(mode(name), 0o600)
  }
})

let damaged = await night()
cleanup(() => damaged[Symbol.asyncDispose]())
await damaged.restore()
test('a changed file, a lost store and a wrong key are each named', async () => {
  let { path } = damaged
  let { bucket, close } = bucketIn(
    path,
    'blobs',
    (at) => open(at, { readOnly: true }),
  )
  let { etag } = (await bucket.head('sha/photo'))!
  close()
  await Deno.writeTextFile(`${path}/files/blobs/${etag}`, 'b photo')
  let { stores }: Record = JSON.parse(
    await Deno.readTextFile(`${path}/restore.json`),
  )
  let lost = stores.find(({ kind }) => kind == 'app')!
  await Deno.remove(`${path}/${lost.file}`)
  let { failed } = await checkRestored(path, words, 'AGE-SECRET-KEY-WRONG')
  equal(failed.map(({ name }) => name), [
    `app ${lost.handle}`,
    'file blobs sha/photo',
    'vault',
  ])
})

let declined = await night()
cleanup(() => declined[Symbol.asyncDispose]())
test('a declined night leaves nothing, and a directory in use is left alone', async () => {
  equal(await declined.restore(false), undefined)
  equal([names(declined.parent), names(declined.path)], [['night'], []])
  await Deno.writeTextFile(`${declined.path}/mine`, 'keep')
  await throws(() => declined.restore(), 'no complete')
  ok(declined.rejected[0].includes('already holds mine'))
  equal(await Deno.readTextFile(`${declined.path}/mine`), 'keep')
})
