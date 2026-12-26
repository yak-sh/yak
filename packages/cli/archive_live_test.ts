import { equal, test, until } from '@yaks/testing'
import { type Comp, mint } from '@yaks/graph'
import { address, valueTools } from '@yaks/blob'
import { scan } from '@yaks/sql'
import { open } from '@yaks/sqlite/db'
import { compose } from './host.ts'

let dir = Deno.makeTempDirSync()
let path = `${dir}/graph.db`
let db = open(path, { scratch: true })
let config = {
  db: path,
  duties: false,
  plugins: [
    {
      use: '@yaks/blob',
      with: {
        packed: true,
        archive: { query: '.result|.context_output|.output.source.call' },
      },
    },
    '@yaks/provenance',
    '@yaks/tools',
    '@yaks/context',
  ],
}
let answer = 'one line of an old command\n'.repeat(100)
let kept = 'the whole of a longer answer\n'.repeat(100)
let reply = 'what the model said back\n'.repeat(100)
let [result, snapshot, said] = [mint(), mint(), mint()]
let created = { at: '2026-01-01T00:00:00.000Z' }

test('upkeep packs old tool answers, which still open by their ids', async () => {
  let host = await compose(config, ['graph'], undefined, { db, process: false })
  let stop = new AbortController()
  let failed: unknown[] = []
  try {
    await host.graph.apply([
      {
        entity: { eid: result },
        created,
        result: {},
        content: { body: answer },
      },
      { entity: { eid: snapshot }, created, context_output: { body: kept } },
      { entity: { eid: said }, created, output: {}, content: { body: reply } },
    ], { trusted: true })
    let running = host.upkeep(stop.signal, (error) => void failed.push(error))
    let live = () => scan(db, 'blob_text').map((r) => String(r.sha))
    await until(() => failed.length > 0 || !live().includes(address(kept)))
    stop.abort()
    await running
    equal(failed, [])
    equal(live().includes(address(answer)), false)
    equal(live().includes(address(reply)), true)
    let [row] = await host.graph.get([result], ['content'])
    equal((row.content as Comp).body, answer)
    let read = valueTools(async (id) => (await host.graph.get([id]))[0])[0]
    let text = JSON.stringify(
      await read.run({
        entity: snapshot,
        component: 'context_output',
        property: 'body',
      }),
    )
    equal(text.includes('the whole of a longer answer'), true)
  } finally {
    stop.abort()
    await host.close()
    db.close()
    Deno.removeSync(dir, { recursive: true })
  }
})
