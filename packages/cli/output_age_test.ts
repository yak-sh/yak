import { equal, test, throws, until } from '@yaks/testing'
import { type Comp, mint } from '@yaks/graph'
import { address, valueTools } from '@yaks/blob'
import { line } from '@yaks/query'
import { scan } from '@yaks/sql'
import { open } from '@yaks/sqlite/db'
import { artifactsAt } from '@yaks/file/blobs'
import { sha256 } from '@yaks/graph/sha256'
import { compose } from './host.ts'

let own = 'zebrafish one line of an old command\n'.repeat(50)
let quoted = 'quokka a line a document quotes\n'.repeat(50)
let created = { at: '2026-01-01T00:00:00.000Z' }

// A host over a file of its own, whose tools have the options given. Without
// versions it keeps no journal, so only trash holds what a deletion took.
let hosted = async (tools: Record<string, unknown>, versions = true) => {
  let dir = Deno.makeTempDirSync()
  let path = `${dir}/graph.db`
  let db = open(path, { scratch: true })
  let host = await compose(
    {
      db: path,
      duties: false,
      plugins: [
        { use: '@yaks/blob', with: { packed: true } },
        '@yaks/provenance',
        '@yaks/doc',
        ...versions ? [{ use: '@yaks/journal', with: { versions: true } }] : [],
        { use: '@yaks/tools', with: tools },
        '@yaks/context',
      ],
    },
    ['graph'],
    undefined,
    { db, process: false },
  )
  let [call, one, two, note] = [mint(), mint(), mint(), mint()]
  await host.graph.apply([
    {
      entity: { eid: call },
      created,
      call: { name: 'shell', args: { command: 'ls' } },
      execution: { by: call },
    },
    {
      entity: { eid: one },
      created,
      result: { call, ms: 5 },
      content: { body: own },
    },
    {
      entity: { eid: two },
      created,
      result: { call, ms: 6 },
      content: { body: quoted },
    },
    { entity: { eid: note }, created, doc: { title: 'Note', body: quoted } },
  ], { trusted: true })
  let live = () => scan(db, 'blob_text').map((r) => String(r.sha))
  let upkeep = async (done: () => boolean) => {
    let stop = new AbortController(), failed: unknown[] = []
    let running = host.upkeep(stop.signal, (error) => void failed.push(error))
    try {
      await until(() => failed.length > 0 || done())
    } finally {
      stop.abort()
      await running
    }
    equal(failed, [])
  }
  let close = async () => {
    await host.close()
    db.close()
    Deno.removeSync(dir, { recursive: true })
  }
  return { host, path, call, one, two, note, live, upkeep, close }
}

test('upkeep deletes old tool output, and keeps the call and what quotes it', async () => {
  let h = await hosted({ expire: { days: 30 } })
  let g = h.host.graph
  try {
    equal((await g.read(line`.content.body~=${'zebrafish'}`)).length, 1)
    await h.upkeep(() => !h.live().includes(address(own)))
    let [call, one, two, note] = await g.get([h.call, h.one, h.two, h.note])
    equal((call.call as Comp).args, { command: 'ls' })
    equal((one.result as Comp).ms, 5)
    equal((one.expired as Comp).size, own.length)
    equal(
      [one, two].map((b) => (b.content as Comp | undefined)?.body ?? null),
      [null, null],
    )
    equal((note.doc as Comp).body, quoted)
    equal(await g.read(line`.content.body~=${'zebrafish'}`), [])
    let read = valueTools(async (id) => (await g.get([id]))[0])[0]
    await throws(
      () => read.run({ entity: h.one, component: 'content', property: 'body' }),
      /deleted after 30 days/,
    )
  } finally {
    await h.close()
  }
})

test('upkeep deletes the files a tool returned, and keeps each one something else names', async () => {
  let h = await hosted({ expire: { days: 30 } })
  let g = h.host.graph, store = artifactsAt(h.path)
  let file = async (name: string) => {
    let bytes = new TextEncoder().encode(name)
    let sha = sha256(bytes)
    await store.put(sha, bytes)
    await g.apply([{
      entity: { eid: sha },
      created,
      artifact: { address: sha, media_type: 'text/plain', size: bytes.length },
    }], { trusted: true })
    return sha
  }
  // One use of a file, and what produced it.
  let use = async (artifact: string, source?: string) => {
    let eid = mint()
    await g.apply([{
      entity: { eid },
      created,
      attachment: { artifact, audience: 'user' },
      content: { body: `file ${artifact}` },
      ...source && { output: { source } },
    }], { trusted: true })
    return eid
  }
  let drop = (eid: string) =>
    g.apply([{ entity: { eid }, $delete: true }], { trusted: true })
  try {
    let names = [
      'returned',
      'deleted',
      'attached',
      'generated',
      'trashed',
      'linked',
    ]
    let [returned, deleted, attached, generated, trashed, linked] =
      await Promise.all(names.map(file))
    let row = await use(returned, h.call)
    await drop(await use(deleted, h.call))
    await use(attached, h.call)
    let person = await use(attached)
    await use(generated, h.note)
    await use(trashed, h.call)
    await drop(await use(trashed))
    await use(linked, h.call)
    await g.apply([{
      entity: { eid: mint() },
      created,
      doc: { title: 'Kept', body: `See [it](/blob/${linked}).` },
    }], { trusted: true })
    await h.upkeep(() => !h.live().includes(address(own)))
    equal(
      await Promise.all(
        [returned, deleted, attached, generated, trashed, linked]
          .map((sha) => store.has(sha)),
      ),
      [false, false, true, true, true, true],
    )
    let [gone, kept, bytes] = await g.get([row, person, returned])
    equal((gone.attachment as Comp).artifact ?? null, null)
    equal((gone.expired as Comp).days, 30)
    equal((kept.attachment as Comp).artifact, attached)
    equal((bytes.artifact as Comp | undefined)?.address ?? null, null)
  } finally {
    await h.close()
  }
})

test('a file only a saved deletion names stays', async () => {
  let h = await hosted({ expire: { days: 30 } }, false)
  let g = h.host.graph, store = artifactsAt(h.path)
  try {
    let shas = await Promise.all(['saved', 'unnamed'].map(async (name) => {
      let bytes = new TextEncoder().encode(name), sha = sha256(bytes)
      await store.put(sha, bytes)
      return sha
    }))
    let person = mint()
    await g.apply([
      ...shas.flatMap((sha) => [
        {
          entity: { eid: sha },
          created,
          artifact: { address: sha, media_type: 'text/plain', size: 5 },
        },
        {
          entity: { eid: mint() },
          created,
          attachment: { artifact: sha },
          output: { source: h.call },
        },
      ]),
      { entity: { eid: person }, created, attachment: { artifact: shas[0] } },
    ], { trusted: true })
    await g.apply([{ entity: { eid: person }, $delete: true }], {
      trusted: true,
    })
    await h.upkeep(() => !h.live().includes(address(own)))
    equal(await Promise.all(shas.map((sha) => store.has(sha))), [true, false])
  } finally {
    await h.close()
  }
})
