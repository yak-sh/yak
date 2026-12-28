// `operator_attachment` in a fork or a helper: the files it can index
// (`sessionFiles`, what the runtime hands the tool) are those of the request it
// was started for, and it copies the one named.
import { equal, ok, test } from '@yaks/testing'
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { attachmentRows } from '@yaks/blob/attachment'
import { docs, keywords } from '@yaks/blob/vocab'
import { attachedOf, sessionFiles } from './operator-files.ts'
import { attachmentTools } from './operator-attachment-tool.ts'

let vocab = loadVocab(docs, keywords)
let g = graph({ vocab, storage: ram(vocab) })
let file = (name: string) => ({
  name,
  mime: 'text/plain',
  key: `acme/${name}`,
  size: name.length,
})
let old = crypto.randomUUID(), now = crypto.randomUUID()
await g.apply([
  ...attachmentRows(
    old,
    ['old.txt', 'cover.txt'].map((n) => attachedOf(file(n))),
  ),
  ...attachmentRows(now, [attachedOf(file('new.txt'))]),
], { trusted: true })
// The child's prefix: the request it was started for, then a later one.
let session = crypto.randomUUID()
let line = (eid: string, seq: number): Bundle => ({
  entity: { eid },
  entry: { session: 'parent', seq },
  content: { body: eid },
})
let entries = [line(now, 1), line(old, 2)]
let context = {
  session,
  call: { entity: { eid: crypto.randomUUID() }, call: {} },
  entries: () => Promise.resolve(entries),
}
let space = { store: 'acme' }
let files = async (row: Bundle) =>
  (await sessionFiles({ g }, space, row)(context as never)).map((f) => f.name)

// The first read through a new graph costs its start-up once, paid here.
await files({ entity: { eid: session }, fork: { request: now } })

for (
  let [who, row] of [
    ['a fork taken for a request', { fork: { request: now } }],
    ['a fork cut from a line', { fork: { from: now } }],
    ['a helper', { spawned: { request: now } }],
  ] as const
) {
  test(`${who} indexes that request's files, not a later one's`, async () => {
    equal(await files({ entity: { eid: session }, ...row }), ['new.txt'])
  })
}

let taken: string[] = []
let [tool] = attachmentTools({
  env: {
    BLOBS: {
      get: (key: string) =>
        Promise.resolve({ body: new Blob([key]).stream() }) as never,
    },
  },
  inApp: () =>
    Promise.resolve({
      space: { eid: 'space', store: 'acme' } as never,
      app: {} as never,
      who: { person: 'ada', role: 'owner' as const },
    }),
  // The app's store takes the rows and answers what it applied.
  store: () =>
    ({
      consume: (_path: string, read: (r: Response) => unknown) =>
        Promise.resolve(read(Response.json([]))),
    }) as never,
  uploads: () =>
    Promise.resolve({
      acceptsOf: () => Promise.resolve(undefined),
      filed: async (...[, , , , body, mime, name]: unknown[]) => {
        taken.push(
          `${name} ${mime} ${await new Response(
            (body as { stream: ReadableStream }).stream,
          ).text()}`,
        )
        return { bundles: [], sha: 'sha', use: 'use', url: '/u', mime }
      },
    } as never),
})(
  null,
  sessionFiles({ g }, space, {
    entity: { eid: session },
    spawned: { request: now },
  }),
)
let run = (index: number) =>
  Promise.resolve(tool.run({ index, app: 'notices' }, context as never))

// So does the first copy.
await run(0)
taken.length = 0

test("a helper's copy files its request's bytes and answers where they are", async () => {
  let answer = JSON.parse(String(await run(0)))
  equal(taken, ['new.txt text/plain acme/.operator/new.txt'])
  equal([answer.blob, answer.name, answer.bytes], ['sha', 'new.txt', 7])
})

test('an index the request has no file at is refused', async () => {
  ok(
    String((await run(1).catch((e) => e)).message).includes(
      'Choose an attachment index',
    ),
  )
})
