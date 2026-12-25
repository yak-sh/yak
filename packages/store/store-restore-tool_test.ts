import { equal, ok, test } from '@yaks/testing'
import { doorOf } from './door.ts'
import { restore } from './store-restore-tool.ts'
import type { Reach } from '@yaks/platform/tool-reach'

// A store whose time lookup lands early, as Cloudflare's may, and the
// bookmarks it was told to wake at.
let fixture = (past: { at: string; to: string; from: string }[]) => {
  let woke: unknown[] = []
  let store = doorOf(async (req) => {
    let url = new URL(req.url)
    if (req.method == 'POST') {
      woke.push((await req.json() as { bookmark: string }).bookmark)
      return Response.json({ undo: 'undo' })
    }
    if (url.searchParams.has('carried')) return Response.json({ orders: 0 })
    return Response.json({
      from: 'now',
      to: url.searchParams.has('at') ? 'early' : '',
    })
  }, 'ada/cookbook')
  let reach = {
    app: () =>
      Promise.resolve({
        space: { eid: 'space', slug: 'ada' },
        app: { eid: 'app', slug: 'cookbook' },
        store,
      }),
  } as unknown as Reach
  let work = {
    person: 'ada',
    directory: { restores: () => Promise.resolve(past) },
    recordRestore: () => Promise.resolve(),
    refreshServing: () => Promise.resolve(),
  } as unknown as Parameters<typeof restore>[1]
  return {
    woke,
    ask: (at: string) => restore(reach, work, { app: 'cookbook', at }),
  }
}

let ago = (ms: number) => new Date(Date.now() - ms).toISOString()

test('undoing a restore wakes the store at the bookmark that restore kept', async () => {
  let at = ago(60_000)
  let { ask, woke } = fixture([
    { at: ago(30_000), to: at, from: 'second' },
    { at, to: ago(90_000), from: 'first' },
  ])
  let { text } = await ask(at)
  equal(woke, ['first'])
  ok(text.includes(`the saved state before the restore requested at ${at}`))
  ok(!text.includes('did not report the actual recovery time'))
})

test('a moment no restore was made at is looked up by its time', async () => {
  let { ask, woke } = fixture([
    { at: ago(30_000), to: ago(90_000), from: 'first' },
  ])
  let at = ago(60_000)
  let { text } = await ask(at)
  equal(woke, ['early'])
  ok(text.includes(`requested time ${at}`))
  ok(text.includes('did not report the actual recovery time'))
  ok(text.includes('writes made before the requested time can be missing'))
})
