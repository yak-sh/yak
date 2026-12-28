import { DIRECTORY } from '@yaks/platform/names'
import { equal, ok, test } from '@yaks/testing'
import { STATIC_QUERY } from '@yaks/store/door'
import { storeOf } from './speaks.ts'
import { KERNEL } from '@yaks/store/meta'
import { seeded, signedPlatform as platform } from './testing.ts'

let p = platform()
let { dir, app } = await seeded(p.env)
let door = storeOf(p.env.STORE, DIRECTORY)
let path = `/query?q=${encodeURIComponent(`.entity.eid=${app.eid}`)}`
let read = () => door(path, {}, { [STATIC_QUERY]: '1' })
let first = await read()
await first.body?.cancel()
let warm = await read()
let before = (await warm.json())[0].doc.title
let reused = Number(warm.headers.get('x-yak-stmts'))
await dir.stamp({
  entities: [{ entity: { eid: app.eid }, doc: { title: 'Changed' } }],
}, KERNEL)
let changed = await read()
let after = (await changed.json())[0].doc.title

test('a typed directory query reuses rows until an authoritative mutation', () => {
  equal(before, 'Cookbook')
  equal(after, 'Changed')
  ok(Number(changed.headers.get('x-yak-stmts')) > reused)
})
