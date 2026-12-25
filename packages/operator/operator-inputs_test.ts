import { resolvers } from '@yaks/fp'
import { equal, test } from '@yaks/testing'
import type { Model, Request } from '@yaks/model'
import { attachmentOf } from '@yaks/blob/attachment'
import { fileContext, showing } from './operator-inputs.ts'
import { SHOWN, shownCost } from '@yaks/session/shown'

// Requests of `bytes` each, answered when the test lets each go.
let asked = () => {
  let started: string[] = []
  let gates = new Map<string, () => void>()
  let model: Model = async (req) => {
    started.push(req.model)
    let { promise, resolve } = resolvers<void>()
    gates.set(req.model, resolve)
    await promise
    return { items: [] } as never
  }
  let { m } = showing({ m: model })
  let ask = (name: string, bytes: number) =>
    m({
      model: name,
      tools: [],
      items: bytes
        ? [{
          kind: 'image',
          bytes: new Uint8Array(bytes),
          mediaType: 'image/png',
          label: name,
        }]
        : [],
    } as Request)
  return { started, go: (name: string) => gates.get(name)!(), ask }
}
let turn = () => new Promise((go) => setTimeout(go))
// The most raw bytes, in whole base64 groups, one file may have and still cost
// under half of SHOWN.
let half = 3 * Math.floor(SHOWN / 2 / shownCost(3))

test('steps showing files share one allowance, counting the base64 copies', async () => {
  equal(shownCost(half) * 2 <= SHOWN, true)
  equal(shownCost(half + 3) * 2 > SHOWN, true)
  let { started, go, ask } = asked()
  let runs = [
    ask('a', half),
    ask('b', half),
    ask('c', half + 3),
    ask('words', 0),
  ]
  await turn()
  equal(started.toSorted(), ['a', 'b', 'words'])
  go('a')
  await runs[0]
  await turn()
  equal(started.toSorted(), ['a', 'b', 'c', 'words'])
  for (let name of ['b', 'c', 'words']) go(name)
  await Promise.all(runs)
})

test('a request costing more than the allowance goes alone', async () => {
  let { started, go, ask } = asked()
  let runs = [ask('big', SHOWN), ask('small', 1)]
  await turn()
  equal(started, ['big'])
  go('big')
  await turn()
  equal(started, ['big', 'small'])
  go('small')
  await Promise.all(runs)
})

test("a conversation's files are read from the bucket at once, not a line at a time", async () => {
  let lines = ['one', 'two', 'three'].map((eid) => ({
    entity: { eid },
    entry: { session: 's', seq: 1 },
    content: { body: eid },
  }))
  let attachments = lines.map((line) => ({
    entity: { eid: attachmentOf(line.entity.eid, 0) },
    attachment: {
      message: line.entity.eid,
      name: `${line.entity.eid}.png`,
      media_type: 'image/png',
      artifact: `sha${line.entity.eid}`,
    },
  }))
  let g = {
    read: () => Promise.resolve(attachments),
    get: (ids: string[]) =>
      Promise.resolve(
        ids.map((eid) => ({ entity: { eid }, artifact: { size: 4 } })),
      ),
  }
  let open = 0, most = 0
  let BLOBS = {
    get: async () => {
      most = Math.max(most, ++open)
      await turn()
      open--
      return { size: 4, arrayBuffer: () => Promise.resolve(new ArrayBuffer(4)) }
    },
  }
  let model = Object.assign(() => {}, { reads: { 'image/png': 1024 } })
  let context = fileContext(
    { g } as never,
    {
      bytes: BLOBS as never,
      asIs: ({ reads }, { mime, size }) => size! <= (reads[mime] ?? -1),
      fileText: () => {
        throw Error('Expected native image bytes')
      },
    },
    () => Promise.resolve({ store: 'ada' } as never),
  )
  let shown = await context(lines as never, [], {
    model: model as never,
    name: 'm',
    session: 's',
  })
  equal(most, 3)
  equal([...shown.keys()].toSorted(), ['one', 'three', 'two'])
  equal([...shown.values()].map((items) => items[0].kind), [
    'image',
    'image',
    'image',
  ])
})
