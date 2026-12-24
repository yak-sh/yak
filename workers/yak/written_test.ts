// File edits on their storage seams, not a platform boot. The directory below
// commits the same bundles through the real RAM transaction and $was guard;
// the bucket holds actual bytes. Connector wording and access live with the
// app_files tests in mcp_deploy_test.ts and files_read_test.ts.
import { clock, test, until } from '@yaks/testing'
import { commandRef } from '@yaks/tools/errors'
import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert'
import { gathered, type Objects } from '@yaks/blob'
import { guard } from '@yaks/graph/guard'
import { digest, token } from '@yaks/graph/sha256'
import { Stale } from '@yaks/graph/errors'
import type { Bundle } from '@yaks/graph/bundle'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import type { Directory } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { addressed } from '@yaks/platform/versions'
import type { Who } from './session.ts'
import {
  anew,
  type AppDraft,
  type Asked,
  type Change,
  chosen,
  deleting,
  type Drafted,
  drafting,
  draftsOf,
  type GitEdit,
  goingBack,
  guessed,
  history,
  modifying,
  NEW,
  previewed,
  releasing,
  replaced,
  restoring,
  shipping,
  type Written,
} from '@yaks/release/written'
import { draftMove } from './draft-move.ts'

let ADA = 'a0000000-0000-4000-8000-0000000000ad'
let APP = 'a0000000-0000-4000-8000-000000000001'
let WHO: Who = { person: ADA, role: 'owner' }
// Two conversations of Ada's own agent, each its connector session.
let ONE: Who = { ...WHO, agent: 'claude-ai', via: 'session-one' }
let TWO: Who = { ...WHO, agent: 'claude-ai', via: 'session-two' }
let SPACE = { slug: 'ada' } as Space
let encode = (text: string) => new TextEncoder().encode(text)
// Content addressing is an input to modifying, as it is at the tool's door.
let contents = Object.fromEntries(
  await Promise.all(
    ['one', 'two', 'three', 'left', 'right'].map(async (text) => [
      text,
      {
        bytes: encode(text),
        sha: await digest(encode(text)),
        size: text.length,
      },
    ]),
  ),
)
let sha = (text: string) => contents[text].sha

// Only the two components this seam reads/writes, with the same nullable
// properties as the directory. Real storage owns atomicity and preconditions.
let vocab = loadVocab({
  $defs: Object.fromEntries(
    Object.entries({
      app: {
        draft: 'string',
        source: 'string',
        version: 'number',
        fence: 'string',
        followed: 'string',
      },
      app_draft: {
        app: 'string',
        base: 'number',
        by: 'string',
        via: 'string',
        at: 'string',
        previewed: 'string',
        branch: 'number',
        commit: 'string',
      },
      written: {
        app: 'string',
        draft: 'string',
        path: 'string',
        sha: 'string',
        was: 'string',
        commit: 'string',
        size: 'number',
        at: 'string',
        by: 'string',
      },
    }).map(([name, props]) => [name, {
      component: true,
      type: 'object',
      properties: Object.fromEntries(
        Object.entries(props).map(([key, type]) => [key, { type }]),
      ),
    }]),
  ),
})

// Match asynchronous storage answers, including rejected synchronous faults.
let answer = <T>(read: () => T): Promise<T> => Promise.resolve().then(read)

// A store's branches as a preview is given them: each made is the next
// number from `first`, and each dropped is said.
let branching = (first = 7) => {
  let next = first
  let dropped: number[] = []
  return {
    make: () => answer(() => next++),
    drop: (branch: number) => answer(() => void dropped.push(branch)),
    dropped,
  }
}

let made = () => {
  let time = clock(Date.parse('2026-10-15T12:00:00Z'))
  let store = ram(vocab)
  store.tx((tx) =>
    tx.patch([{
      entity: { eid: APP },
      app: { version: 0 },
    }])
  )
  let app = (): App =>
    ({
      eid: APP,
      slug: 'notes',
      ...(store.get([APP])[0].app as object),
    }) as App
  let collisions = 0
  let skew = 0
  // The row as this request first read it, as the directory answers a
  // request (hops.ts `recall`) until it writes there or asks again.
  let seen: App | undefined
  let dir = {
    app: () => Promise.resolve(seen ??= app()),
    reread: () => {
      seen = undefined
    },
    newestWrite: () =>
      answer(() =>
        store.read(`.written.app=${APP}`).map((b) => ({
          eid: b.entity.eid,
          at: String((b.written as { at?: string }).at ?? ''),
        })).sort((a, b) => a.at < b.at ? 1 : a.at > b.at ? -1 : 0)[0]?.eid ??
          null
      ),
    drafts: (): Promise<AppDraft[]> =>
      answer(() =>
        store.read(`.app_draft.app=${APP}`).map((b) =>
          ({
            eid: b.entity.eid,
            base: null,
            by: null,
            via: null,
            at: null,
            previewed: null,
            branch: null,
            ...(b.app_draft as object),
          }) as AppDraft
        )
      ),
    written: (_app: App, draft?: string): Promise<Written[]> =>
      answer(() =>
        store.read(`.written.app=${APP}`).filter((b) =>
          !draft || (b.written as { draft?: string }).draft == draft
        ).map((b) =>
          ({
            eid: b.entity.eid,
            draft: null,
            sha: null,
            was: null,
            size: null,
            at: null,
            by: null,
            ...(b.written as object),
          }) as Written
        )
      ),
    stamp: ({ entities }: { entities: Bundle[] }) =>
      answer(() => {
        seen = undefined
        try {
          return store.tx((tx) => {
            guard(entities, tx, vocab)
            tx.patch(entities)
            return entities
          })
        } catch (e) {
          if (e instanceof Stale) collisions++
          throw e
        }
      }),
  } as unknown as Directory
  let bytes = new Map<string, Uint8Array<ArrayBuffer>>()
  let puts: string[] = []
  let heard: Drafted[] = []
  let raw: Objects = {
    has: (key) => Promise.resolve(bytes.has(key)),
    put: async (key, value) => {
      let got = await gathered(value)
      return answer(() => {
        puts.push(key)
        bytes.set(key, got)
      })
    },
    swap: () => Promise.reject(new Error('nothing here swaps')),
    read: (key) => Promise.resolve(bytes.get(key) ?? null),
    get: (key) =>
      answer(() => {
        let value = bytes.get(key)
        if (!value) throw new Error(`no blob at ${key}`)
        return value
      }),
    load: (key) =>
      answer(() => {
        let value = bytes.get(key)
        return value ? { bytes: value, version: key } : null
      }),
    open: (key) =>
      answer(() => {
        let value = bytes.get(key)
        return value
          ? {
            size: value.byteLength,
            version: key,
            read: (range) =>
              Promise.resolve(
                new Response(
                  range ? value.slice(range.from, range.to + 1) : value,
                ).body!,
              ),
          }
          : null
      }),
    delete: (keys) =>
      answer(() => {
        for (let key of [keys].flat()) bytes.delete(key)
      }),
    list: (prefix) =>
      Promise.resolve(
        [...bytes.keys()].filter((k) => k.startsWith(prefix)).sort(),
      ),
    uploaded: () =>
      answer(() => {
        throw new Error('edits do not sweep')
      }),
  }
  let edit = <T>(
    act: Parameters<typeof modifying<T>>[5],
    who = WHO,
    asked?: Asked,
    git?: GitEdit,
  ) =>
    modifying(
      raw,
      dir,
      SPACE,
      app(),
      who,
      act,
      (news) => Promise.resolve(void heard.push(news)),
      asked,
      { ...time, now: () => time.now() + skew },
      git,
    )
  let write = (sent: Record<string, string>, who = WHO, asked?: Asked) =>
    edit(
      () =>
        Promise.resolve({
          changes: Object.entries(sent).map(([path, text]) => ({
            path,
            ...contents[text],
          })),
          value: null,
        }),
      who,
      asked,
    )
  let drafts = () => draftsOf(dir, app())
  let draft = async (who = WHO, asked?: string) =>
    drafting(raw, dir, app(), chosen(app(), await drafts(), who, asked))
  let read = async (path: string, who = WHO, asked?: string) => {
    let d = await draft(who, asked)
    let bytes = await d.view.read(`${d.root}/${path}`)
    return bytes && new TextDecoder().decode(bytes)
  }
  let past = (path: string) => history(dir, app(), path)
  let restore = async (
    path: string,
    asked: { sha?: string; at?: number } = {},
  ) => {
    let d = await draft()
    let all = await past(path)
    let { want } = restoring(all, d.files[path] ?? null, asked)
    assert(want)
    assert(await raw.has(addressed(want)))
    let change: Change = {
      path,
      sha: want,
      size: all.find((w) => w.sha == want)?.size,
    }
    return edit(() => Promise.resolve({ changes: [change], value: null }))
  }
  let back = async () => {
    let undo = goingBack(await dir.written(app()))
    assert(undo)
    return edit(() => Promise.resolve({ changes: undo.changes, value: null }))
  }
  let remove = (path: string) =>
    edit((d, _app, attempt) => answer(() => deleting(d, path, attempt)))
  return {
    edit,
    write,
    read,
    puts,
    heard,
    drafts,
    app,
    // The draft a read naming none takes.
    guess: async (who = WHO) => guessed(dir, app(), await drafts(), who),
    // The caller's own draft, previewed: its writes are told from then on.
    preview: async (who = WHO, asked?: string, branches = branching()) =>
      previewed(
        dir,
        SPACE,
        app(),
        chosen(app(), await drafts(), who, asked)!,
        who,
        branches,
      ),
    // The app as it stood before drafts were rows: one draft, `app.draft`,
    // whose writes name it.
    legacy: (id: string, rows: Record<string, string>) => {
      for (let text of Object.values(rows)) {
        bytes.set(addressed(sha(text)), contents[text].bytes)
      }
      return store.tx((tx) =>
        tx.patch([
          { entity: { eid: APP }, app: { draft: id } },
          ...Object.entries(rows).map(([path, text], i) => ({
            entity: { eid: `00000000-0000-4000-8000-00000000000${i}` },
            written: {
              app: APP,
              draft: id,
              path,
              sha: sha(text),
              size: text.length,
              at: '2026-10-01T00:00:00.000Z',
              by: ADA,
            },
          })),
        ])
      )
    },
    past,
    restore,
    back,
    remove,
    draft,
    time,
    collisions: () => collisions,
    // Another request's release holding the app's edits, or lifting its fence.
    fence: (fence: string | null) =>
      store.tx((tx) => tx.patch([{ entity: { eid: APP }, app: { fence } }])),
    skew: (ms: number) => {
      skew = ms
    },
  }
}

// Each case has its own store; construction and initial state are inputs,
// while writes and their assertions stay in the timed behavior.
let firstWrite = made()
let repeatedWrite = made()
await repeatedWrite.write({ 'a.txt': 'one', 'b.txt': 'two' })
repeatedWrite.puts.length = 0
test('a first write sends every new file at its content address', async () => {
  let { write, puts } = firstWrite
  let first = await write({ 'a.txt': 'one', 'b.txt': 'two' })
  assertEquals(first.wrote, ['a.txt', 'b.txt'])
  assertEquals(
    puts.sort(),
    [addressed(sha('one')), addressed(sha('two'))].sort(),
  )
})
let unfollowed = made()
test('a write tells its files and shas once they land at the draft’s own link, on its branch once previewed; one that changes nothing tells nobody', async () => {
  let { write, heard, draft, preview } = made()
  await write({ 'a.txt': 'two' })
  heard.length = 0
  let link = (await preview()).eid
  await write({ 'a.txt': 'one', 'b.txt': 'two' })
  await write({ 'a.txt': 'one' })
  await unfollowed.write({ 'a.txt': 'one' })
  assertEquals(unfollowed.heard.map((h) => h.branch), [null])
  let at = (await draft()).rows.map((w) => w.at!).sort().at(-1)!
  assertEquals(heard, [{
    app: APP,
    link,
    draft: link,
    branch: 7,
    files: [
      { path: 'a.txt', sha: sha('one') },
      { path: 'b.txt', sha: sha('two') },
    ],
    at,
  }])
})
test('two first previews of a draft at once keep one branch, and drop the other', async () => {
  let { write, drafts, preview } = made()
  await write({ 'a.txt': 'one' })
  let branches = branching()
  let both = await Promise.all([
    preview(WHO, undefined, branches),
    preview(WHO, undefined, branches),
  ])
  let [kept] = await drafts()
  assertEquals(both.map((d) => d.branch), [kept.branch, kept.branch])
  assertEquals(branches.dropped, [kept.branch == 7 ? 8 : 7])
})
test('a write sent again sends only what did not land, and says so', async () => {
  let { write, puts } = repeatedWrite
  let again = await write({ 'a.txt': 'one', 'b.txt': 'two', 'c.txt': 'three' })
  assertEquals(puts, [addressed(sha('three'))])
  assertEquals({ wrote: again.wrote, already: again.already }, {
    wrote: ['c.txt'],
    already: ['a.txt', 'b.txt'],
  })
})

// One path written twice, ten milliseconds apart, and a moment between.
let rewritten = async () => {
  let edits = made()
  await edits.write({ 'page.html': 'one' })
  await edits.time.advance(5)
  let between = edits.time.now()
  await edits.time.advance(5)
  await edits.write({ 'page.html': 'two' })
  edits.puts.length = 0
  return { ...edits, between }
}

test('a path answers its own past, and which of it a restore puts back', async () => {
  let { past, between } = await rewritten()
  let all = await past('page.html')
  assertEquals([all[0].sha, all[0].size], [sha('two'), 3])
  assertEquals(replaced(all), [{ sha: sha('one'), at: all[0].at, by: ADA }])
  // What it held before, what a sha names, and what it held at a moment.
  let put = (asked = {}) => restoring(all, sha('two'), asked).want
  assertEquals(put(), sha('one'))
  assertEquals(put({ sha: sha('two') }), sha('two'))
  assertEquals(put({ at: between }), sha('one'))
})

test('a path is put back without moving bytes, and the restore is history', async () => {
  let { read, puts, past, restore, time } = await rewritten()
  await time.advance(1)
  await restore('page.html')
  assertEquals(await read('page.html'), 'one')
  assertEquals((await past('page.html')).length, 3)
  assertEquals(replaced(await past('page.html')).length, 2)
  assertEquals(puts, [])
})

test('a file deleted comes back, and a delete sent again says so', async () => {
  let { write, remove, restore, read, draft } = made()
  await write({ 'a.txt': 'one', 'b.txt': 'two' })
  assertEquals((await remove('a.txt')).value, true)
  assertEquals(Object.keys((await draft()).files), ['b.txt'])
  assertEquals((await remove('a.txt')).value, false)
  await restore('a.txt')
  assertEquals(await read('a.txt'), 'one')
  assertThrows(
    () =>
      deleting(
        { files: {}, rows: [] } as unknown as Awaited<ReturnType<typeof draft>>,
        'missing.txt',
      ),
    Error,
    'no file missing.txt',
  )
})

let fencedWrite = made()
await fencedWrite.write({ 'a.txt': 'one' })
test('a write into the draft a release took goes ahead once another request lifts its fence', async () => {
  let { write, read, fence, drafts, time } = fencedWrite
  let [taken] = await drafts()
  fence(`${time.now()}:release:${taken.eid}`)
  let done = false
  let wrote = write({ 'a.txt': 'two' }).finally(() => done = true)
  try {
    await until(() => time.pending() || done)
    assert(!done, 'the write waits on the release')
  } finally {
    fence(null)
    await time.advance(250)
  }
  assertEquals((await wrote).wrote, ['a.txt'])
  assertEquals(await read('a.txt'), 'two')
})

let otherRelease = made()
await otherRelease.write({ 'a.txt': 'one' })
test('a write goes ahead while a release of another draft, or of no draft, holds its fence', async () => {
  let { write, read, fence, time } = otherRelease
  for (let [held, text] of [['release:another', 'two'], ['release', 'one']]) {
    fence(`${time.now()}:${held}`)
    assertEquals((await write({ 'a.txt': text })).wrote, ['a.txt'])
    assertEquals(await read('a.txt'), text)
  }
})

test('many writes at once, each moving the draft’s commit, all land', async () => {
  let { edit } = made()
  let wrote = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      edit(
        () =>
          Promise.resolve({
            changes: [{ path: `${i}.txt`, ...contents.one }],
            value: null,
          }),
        WHO,
        undefined,
        { commit: `c${i}` },
      )),
  )
  assertEquals(wrote.flatMap((w) => w.wrote).length, 12)
})

test('writes made at once land together, not one round each', async () => {
  let { write, read, heard, collisions } = made()
  let paths = Array.from({ length: 12 }, (_, i) => `${i}.txt`)
  let wrote = await Promise.all(paths.map((path) => write({ [path]: 'one' })))
  assertEquals(wrote.flatMap((w) => w.wrote).sort(), paths.sort())
  assertEquals(new Set(wrote.map((w) => w.draft)).size, 1)
  // The first goes alone; the rest came while it went, and go as one.
  assertEquals([heard.length, collisions()], [2, 0])
  for (let path of paths) assertEquals(await read(path), 'one')
})

test('of writes made at once, one that fails fails alone', async () => {
  let { edit, write, read } = made()
  let [bad, good] = await Promise.allSettled([
    edit(() => Promise.reject(new Error('no'))),
    write({ 'b.txt': 'two' }),
  ])
  assertEquals(bad.status, 'rejected')
  assertEquals(good.status, 'fulfilled')
  assertEquals(await read('b.txt'), 'two')
})

let concurrentWrites = made()
let sameHeadWrites = made()
await sameHeadWrites.write({ 'a.txt': 'one' })
test('two writers at once lose neither write', async () => {
  let { write, read } = concurrentWrites
  await Promise.all([write({ 'a.txt': 'one' }), write({ 'b.txt': 'two' })])
  assertEquals(await read('a.txt'), 'one')
  assertEquals(await read('b.txt'), 'two')
})

test('two writes of one path at once both stay in its history', async () => {
  let { write, read, past } = sameHeadWrites
  await Promise.all([write({ 'a.txt': 'left' }), write({ 'a.txt': 'right' })])
  let now = (await read('a.txt'))!
  assert(['left', 'right'].includes(now), now)
  let all = await past('a.txt')
  for (let text of ['left', 'right']) {
    assert(all.some((w) => w.sha == sha(text)))
  }
  assertEquals(
    replaced(all).map((w) => w.sha).sort(),
    [sha('one'), sha(now == 'left' ? 'right' : 'left')].sort(),
  )
})

let clockedWrites = made()
let resumedClockWrites = made()
await resumedClockWrites.write({ 'a.txt': 'one' })
resumedClockWrites.skew(-60_000)
await resumedClockWrites.write({ 'a.txt': 'left' })
await resumedClockWrites.write({ 'a.txt': 'right' })
let otherClockedWrites = made()
await clockedWrites.write({ 'a.txt': 'one' })
let firstClockedAt = (await clockedWrites.past('a.txt'))[0].at!
test('edits sort after their persisted head when the clock stops or moves back', async () => {
  let { write, read, past, skew } = clockedWrites
  let first = firstClockedAt
  skew(-60_000)
  await write({ 'a.txt': 'left' })
  await write({ 'a.txt': 'right' })
  assertEquals(await read('a.txt'), 'right')
  let all = await past('a.txt')
  assertEquals(
    all.map((w) => w.at),
    [2, 1, 0].map((ms) => new Date(Date.parse(first) + ms).toISOString()),
  )
  assertEquals(
    restoring(all, sha('right'), { at: Date.parse(first) }).want,
    sha('one'),
  )
  assertEquals(
    restoring(all, sha('right'), { at: Date.parse(first) + 1 }).want,
    sha('left'),
  )
})

test('a resumed clock supplies the next edit timestamp', async () => {
  let { write, read, past, time, skew } = resumedClockWrites
  skew(0)
  await time.advance(60_000)
  await write({ 'a.txt': 'two' })
  assertEquals((await past('a.txt'))[0].at, new Date(time.now()).toISOString())
  assertEquals(await read('a.txt'), 'two')
})

test('a separate app starts at its own clock, not another draft’s future stamp', async () => {
  let first = firstClockedAt
  let other = otherClockedWrites
  await other.write({ 'b.txt': 'three' })
  assertEquals((await other.past('b.txt'))[0].at, first)
})

test('going back undoes the newest write across its files, and again the one before, down to nothing', async () => {
  let { write, back, draft, read, time } = made()
  let files = async () =>
    Object.fromEntries(
      await Promise.all(
        Object.keys((await draft()).files).sort().map(
          async (path) => [path, await read(path)],
        ),
      ),
    )
  await write({ 'a.txt': 'one' })
  await time.advance(1)
  await write({ 'a.txt': 'two', 'b.txt': 'left' })
  await time.advance(1)
  await back()
  assertEquals(await files(), { 'a.txt': 'one' })
  await time.advance(1)
  await back()
  assertEquals(await files(), {})
  assertEquals(goingBack((await draft()).rows), undefined)
})

let apart = made()
test('two conversations under one person each write in a draft of their own, and a browser in a third', async () => {
  let { write, read, drafts } = apart
  let one = await write({ 'a.txt': 'left' }, ONE)
  let two = await write({ 'a.txt': 'right' }, TWO)
  let hands = await write({ 'b.txt': 'three' })
  assertEquals(
    [await read('a.txt', ONE), await read('a.txt', TWO), await read('a.txt')],
    ['left', 'right', null],
  )
  assertEquals(await read('b.txt', ONE), null)
  assertEquals(
    (await drafts()).map((d) => [d.eid, d.by, d.via, d.base]).sort(),
    [
      [one.draft, ADA, 'session-one', 0],
      [two.draft, ADA, 'session-two', 0],
      [hands.draft, ADA, null, 0],
    ].sort(),
  )
  // The same conversation goes on in the draft it opened.
  assertEquals((await write({ 'c.txt': 'two' }, ONE)).draft, one.draft)
})

let several = made()
test('one conversation opens several drafts on purpose, and names the one each call means', async () => {
  let { write, read, guess, preview } = several
  let first = await write({ 'a.txt': 'left' }, ONE)
  let second = await write({ 'a.txt': 'right' }, ONE, NEW)
  assert(first.draft != second.draft)
  assertEquals(await read('a.txt', ONE, second.draft!), 'right')
  assertEquals(await read('a.txt', ONE, first.draft!), 'left')
  let unnamed = await write({ 'a.txt': 'one' }, ONE).catch((e) => e)
  assert(String(unnamed.message).includes(first.draft!), unnamed.message)
  assert(String(unnamed.message).includes(second.draft!), unnamed.message)
  await write({ 'b.txt': 'two' }, ONE, second.draft!)
  assertEquals(await read('b.txt', ONE, second.draft!), 'two')
  assertEquals(await read('b.txt', ONE, first.draft!), null)
  // A read naming none takes the one last written, then the one previewed.
  let latest = async () => (await guess(ONE))?.eid
  assertEquals(await latest(), second.draft)
  await several.time.advance(5)
  await write({ 'c.txt': 'one' }, ONE, first.draft!)
  assertEquals(await latest(), first.draft)
  await several.time.advance(5)
  await preview(ONE, second.draft!)
  assertEquals(await latest(), second.draft)
})

let resend = made()
test('a draft a call opens and the call run again after it was cut off land in one draft', async () => {
  let { write, drafts } = resend
  await write({ 'a.txt': 'left' }, ONE)
  let second = await write({ 'a.txt': 'right' }, ONE, anew(NEW, 'c1'))
  let again = await write({ 'a.txt': 'right' }, ONE, anew(NEW, 'c1'))
  assertEquals([again.draft, again.wrote, again.already], [
    second.draft,
    [],
    ['a.txt'],
  ])
  assertEquals((await drafts()).length, 2)
})

let alike = made()
test('two calls that open a draft each with the same files open two drafts', async () => {
  let { write, drafts } = alike
  let one = await write({ 'a.txt': 'left' }, ONE, anew(NEW, 'c1'))
  let two = await write({ 'a.txt': 'left' }, ONE, anew(NEW, 'c2'))
  let bare = await write({ 'a.txt': 'left' }, ONE, NEW)
  assertEquals(new Set([one.draft, two.draft, bare.draft]).size, 3)
  assertEquals((await drafts()).length, 3)
})

let racing = made()
test('two first writes of one conversation at once land in one draft', async () => {
  let { write, drafts } = racing
  let [a, b] = await Promise.all([
    write({ 'a.txt': 'one' }, ONE),
    write({ 'b.txt': 'two' }, ONE),
  ])
  assertEquals(a.draft, b.draft)
  assertEquals((await drafts()).length, 1)
})

let shared = made()
shared.legacy('d0000000-0000-4000-8000-0000000000d1', { 'a.txt': 'one' })
test('the one draft an app held before drafts were rows is an open draft nobody owns, and writing in it makes its row', async () => {
  let { write, read, drafts, app } = shared
  let id = 'd0000000-0000-4000-8000-0000000000d1'
  assertEquals((await drafts()).map((d) => [d.eid, d.by, d.legacy]), [
    [id, null, true],
  ])
  // Nobody's own: a conversation that names nothing starts its own.
  assertEquals(await read('a.txt', ONE), null)
  assertEquals(await read('a.txt', ONE, id), 'one')
  await write({ 'b.txt': 'two' }, ONE, id)
  assertEquals(app().draft ?? null, null)
  assertEquals(
    (await drafts()).map((d) => [d.eid, d.by, d.via, d.at, d.legacy]),
    [[id, null, null, '2026-10-01T00:00:00.000Z', undefined]],
  )
  assertEquals(
    [await read('a.txt', ONE, id), await read('b.txt', ONE, id)],
    ['one', 'two'],
  )
})

let mine = (eid: string, by: string | null, via: string | null) =>
  ({
    eid,
    base: 1,
    by,
    via,
    at: null,
    previewed: null,
    branch: null,
  }) as AppDraft
let APPROW = { eid: APP, slug: 'notes' } as App
let BEN = 'b0000000-0000-4000-8000-0000000000be'
test('a release takes the draft named, else the conversation’s own, else the person’s one open draft, and asks when there are several', () => {
  let drafts = [
    mine('one', ADA, 'session-one'),
    mine('ben', BEN, null),
    mine('old', null, null),
  ]
  let retry = (id: string) => commandRef('app_deploy', { draft: id })
  assertEquals(releasing(APPROW, drafts, ONE, retry)?.eid, 'one')
  assertEquals(releasing(APPROW, drafts, ONE, retry, 'ben')?.eid, 'ben')
  assertThrows(
    () => releasing(APPROW, drafts, TWO, retry),
    Error,
    commandRef('app_deploy', { draft: 'old' }).text,
  )
  assertEquals(releasing(APPROW, drafts.slice(0, 2), TWO, retry)?.eid, 'one')
  assertEquals(releasing(APPROW, [drafts[1]], TWO, retry), null)
  assertThrows(() => chosen(APPROW, drafts, ONE, 'gone'), Error, 'released')
  let two = [...drafts, mine('two', ADA, 'session-one')]
  assertThrows(
    () => chosen(APPROW, two, ONE),
    Error,
    "2 drafts of notes: pass draft: '<id>', one of one, two",
  )
})

test('a ship prefers the conversation’s latest work, then the caller’s newest draft', async () => {
  let first = { ...mine('first', ADA, ONE.via!), at: '1', previewed: '3' }
  let second = { ...mine('second', ADA, ONE.via!), at: '2' }
  let other = { ...mine('other', BEN, null), at: '4' }
  let dir = { written: () => Promise.resolve([]) }
  let drafts = [other, first, second]

  assertEquals((await shipping(dir, APPROW, drafts, ONE))?.eid, 'first')
  assertEquals((await shipping(dir, APPROW, drafts, TWO))?.eid, 'second')
  assertEquals(
    (await shipping(dir, APPROW, drafts, ONE, 'second'))?.eid,
    'second',
  )
  assertEquals(await shipping(dir, APPROW, [other], ONE), null)
  await assertRejects(
    () =>
      shipping(dir, APPROW, [first, { ...second, previewed: '3' }, other], ONE),
    Error,
    "pass draft: '<id>', one of first, second",
  )
})

test('the mover makes each app.draft a row of the same eid with the live version as its base', () => {
  let id = 'd0000000-0000-4000-8000-0000000000d1'
  let at = '2026-10-01T00:00:00.000Z'
  assertEquals(
    draftMove(
      { entity: { eid: APP }, app: { draft: id, version: 3 } },
      () => [{ entity: { eid: 'w' }, written: { at } }],
    ),
    [
      {
        entity: { eid: id },
        app_draft: { app: APP, base: 3, at },
        $was: { app_draft: { app: token(null) } },
      },
      {
        entity: { eid: APP },
        app: { draft: null },
        $was: { app: { draft: token(id) } },
      },
    ],
  )
  assertEquals(draftMove({ entity: { eid: APP }, app: { version: 3 } }), [])
})
