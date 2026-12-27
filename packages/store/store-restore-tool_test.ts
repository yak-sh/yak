import { equal, ok, test } from '@yaks/testing'
import type { Noted } from '@yaks/durable-object/notes'
import { doorOf } from './door.ts'
import { restore } from './store-restore-tool.ts'
import type { Reach } from '@yaks/platform/tool-reach'

// A store whose time lookup lands early, as Cloudflare's may, and the
// bookmarks it was told to wake at.
let fixture = (
  past: { at: string; to: string; from: string }[],
  noted?: Noted,
) => {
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
      noted,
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

test('a moment the store noted is restored from its note, and says what it holds', async () => {
  let at = ago(60_000)
  let last = Date.parse(ago(70_000))
  let quiet = fixture([], { bookmark: 'noted', last })
  let { text } = await quiet.ask(at)
  equal(quiet.woke, ['noted'])
  ok(text.includes('every row written by then and none written after'))

  let next = Date.parse(ago(65_000))
  let busy = fixture([], { bookmark: 'noted', last, next })
  text = (await busy.ask(at)).text
  equal(busy.woke, ['noted'])
  ok(text.includes(`from ${new Date(next).toISOString()} on are missing`))
})

test('a note from before a restore is not trusted after it', async () => {
  let { ask, woke } = fixture(
    [{ at: ago(65_000), to: ago(90_000), from: 'first' }],
    { bookmark: 'noted', last: Date.parse(ago(70_000)) },
  )
  await ask(ago(60_000))
  equal(woke, ['early'])
})
