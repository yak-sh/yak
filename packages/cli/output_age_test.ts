import { equal, test, throws, until } from '@yaks/testing'
import { type Comp, mint } from '@yaks/graph'
import { address, valueTools } from '@yaks/blob'
import { line } from '@yaks/query'
import { scan } from '@yaks/sql'
import { open } from '@yaks/sqlite/db'
import { compose } from './host.ts'

let own = 'zebrafish one line of an old command\n'.repeat(50)
let quoted = 'quokka a line a document quotes\n'.repeat(50)
let created = { at: '2026-01-01T00:00:00.000Z' }

// A host over a file of its own, whose tools have the options given.
let hosted = async (tools: Record<string, unknown>) => {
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
        { use: '@yaks/journal', with: { versions: true } },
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
  return { host, call, one, two, note, live, upkeep, close }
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
