// A store's tools run from a worker, over a real door (./tool-door.ts).
import { api, faults } from '@yaks/api'
import { type Bundle, graph, type NamedTool } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal, ok, test } from '@yaks/testing'
import { runner } from '@yaks/tools'
import { Busy, CallError, Interrupted } from '@yaks/tools/errors'
import { toolEid } from '@yaks/tools/result'
import { docsOf } from './documents.ts'
import { loadVocab } from '@yaks/vocab'
import { storeTools, toolDoor } from './tool-door.ts'

let vocab = loadVocab(docsOf([{
  $defs: {
    note: { component: true, properties: { body: { type: 'string' } } },
  },
}]))
let own = graph({ storage: ram(vocab), vocab })
let tool = (name: string, run: NamedTool['run']): NamedTool => ({
  name,
  description: name,
  inputSchema: { type: 'object', properties: {} },
  run,
})
let throwing = (name: string, error: Error) =>
  tool(name, () => Promise.reject(error))
// A refusal of its own kind, under its own name.
class Unready extends CallError {
  override name = 'Unready'
}
let ran = 0
let tools = [
  tool('note_new', () => {
    ran++
    return Promise.resolve([{ entity: { eid: 'n1' }, note: { body: 'hi' } }])
  }),
  throwing('no', new CallError('missing', 'No such note', 'Look again')),
  throwing('unready', new Unready('land', 'Commit first')),
  throwing('later', new Busy('full', 250)),
  throwing('cut', new Interrupted('stopped', 'withdrawn')),
  throwing('broken', new TypeError('x is undefined')),
]
let door = api({
  graph: own,
  trust: () => ({ graph: own, actor: null }),
  trusted: toolDoor(() => ({
    tools,
    reply: (_call, _answer, wrote) =>
      Promise.resolve(wrote.map((b) => ({
        entity: { eid: 'said' },
        note: { body: b.entity.eid },
      }))),
  })),
})
let lent = await storeTools(
  async (path, init) => await door(new Request(`http://store${path}`, init)),
  () => vocab,
)
let named = (name: string) => lent.tools.find((t) => t.name == name)!
let call: Bundle = { entity: { eid: 'c1' }, call: { args: {} } }
let thrown = async (name: string) =>
  await Promise.resolve(named(name).run(call, own)).then(
    () => undefined,
    (e) => e,
  )

test("a store's tool runs there, and its answer lands through the caller's runner", async () => {
  let landed: Bundle[][] = []
  let mine = {
    ...own,
    apply: (async (bundles, opts) => {
      landed.push(bundles)
      return await own.apply(bundles, opts)
    }) as typeof own.apply,
  }
  let answer = await runner(mine, { tools: lent.tools, reply: lent.reply })
    .inside({
      entity: { eid: 'c1' },
      call: { to: toolEid('note_new'), args: {} },
    })
  equal([ran, landed.length], [1, 1])
  equal((await own.get(['n1']))[0].note, { body: 'hi' })
  equal(answer.at(-1)?.note, { body: 'n1' })
})

test('what a tool throws keeps its kind', async () => {
  let no = await thrown('no')
  ok(no instanceof CallError)
  equal([no.code, no.summary, no.detail], [
    'missing',
    'No such note',
    'Look again',
  ])
  let unready = await thrown('unready')
  ok(unready instanceof CallError)
  equal([unready.name, unready.code, unready.summary], [
    'Unready',
    'land',
    'Commit first',
  ])
  let later = await thrown('later')
  ok(later instanceof Busy)
  equal(later.after, 250)
  let cut = await thrown('cut')
  ok(cut instanceof Interrupted)
  equal(cut.code, 'withdrawn')
})

test('a store without a meaning index lends none', () => {
  equal(lent.meaning, undefined)
})

test("a tool's defect is the worker's to report, not the door's too", async () => {
  let told: unknown[] = []
  let off = faults((error) => void told.push(error))
  try {
    let broken = await thrown('broken')
    equal([broken.name, broken.message, broken.status], [
      'TypeError',
      'x is undefined',
      500,
    ])
  } finally {
    off()
  }
  equal(told, [])
})
