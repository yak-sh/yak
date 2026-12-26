import { address } from '@yaks/blob'
import { recordPack, storePack } from '@yaks/blob/packs'
import { artifactsAt } from '@yaks/file/blobs'
import { type Comp, identityEid, mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { type Deps, react, transcript } from '@yaks/session'
import { among, array, col } from '@yaks/sql'
import { open } from '@yaks/sqlite/db'
import { unit } from '@yaks/sqlite/unit'
import { equal, ok, test } from '@yaks/testing'
import { compose } from './host.ts'

let dir = Deno.makeTempDirSync()
let path = `${dir}/graph.db`
let db = open(path, { scratch: true })
let host = await compose(
  {
    db: path,
    duties: false,
    plugins: [
      '@yaks/blob',
      '@yaks/kernel',
      '@yaks/provenance',
      '@yaks/model',
      '@yaks/session',
      '@yaks/journal',
    ],
  },
  ['graph'],
  undefined,
  { db, process: false },
)
let g = host.graph
let archive = async (...texts: string[]) => {
  let entries = new Map(texts.map((text) => [address(text), text]))
  let object = await storePack(artifactsAt(path), entries)
  unit(db, () => {
    recordPack(db, object, [...entries.keys()])
    db.query({
      t: 'delete',
      from: 'blob_text',
      where: among(col('sha'), array([...entries.keys()])),
    })
  })
}

let stopped = mint(), notice = mint()
let control = '[Request interrupted by user]'
let file = mint()
await g.apply([
  { entity: { eid: stopped }, session: {} },
  { entity: { eid: file }, file: { path: 'import.jsonl' } },
  {
    entity: { eid: notice },
    entry: { session: stopped, seq: 1 },
    notice: {},
    lines: { file, start: 1 },
    content: { body: control },
  },
], { trusted: true })

let status = async () =>
  (await g.read(
    line`.entity.eid=${stopped}&.session.status=stopped .fields=session.status`,
  ))[0]?.session
let change = async () => {
  let [row] = await g.read(
    line`._change.target=${notice}&._change.component=content .fields=_change.value`,
  )
  return (row?._change as Comp | undefined)?.value
}

let beforeStatus = await status()
let beforeChange = await change()
await archive(control)

test('session status reads a packed cancellation notice', async () => {
  equal(beforeStatus, { status: 'stopped' })
  equal(await status(), beforeStatus)
})

test('journal change values read packed text, not its address', async () => {
  equal(beforeChange, { body: control })
  equal(await change(), beforeChange)
})

let model = identityEid('model', ['fixture'])
await g.apply([{ entity: { eid: model }, model: { name: 'fixture' } }])
let pending = async (answer: string) => {
  let session = mint()
  await g.apply([
    { entity: { eid: session }, session: {} },
    {
      entity: { eid: mint() },
      entry: { session, seq: 1 },
      using: { model },
      content: { body: 'Read the listing.' },
    },
  ], { trusted: true })
  let deps: Deps = {
    tools: [{
      name: 'list',
      description: 'List the files.',
      parameters: { type: 'object', properties: {} },
      run: () => answer,
    }],
    model: (req) =>
      Promise.resolve({
        id: 'fixture-reply',
        model: req.model,
        items: [{ kind: 'call', id: 'list', name: 'list', args: '{}' }],
      }),
  }
  await react(g, session, deps)
  await react(g, session, deps)
  let [result] = (await transcript(g, session)).filter((row) => row.result)
  await g.apply([{
    entity: result.entity,
    result: { ms: 1 },
  }], { trusted: true })
  return { session, deps, body: String((result.content as Comp).body) }
}

test('a resumed session tells the model its old tool output was deleted', async () => {
  let { session, deps, body } = await pending('An expired listing.')
  let [result] = (await transcript(g, session)).filter((row) => row.result)
  await g.apply([{
    entity: result.entity,
    content: { body: null },
    expired: { days: 30, size: body.length },
  }], { trusted: true })
  let sent = ''
  await react(g, session, {
    ...deps,
    model: (req) => {
      sent = JSON.stringify(req.items)
      return Promise.resolve({ id: 'resumed', model: req.model, items: [] })
    },
  })
  ok(sent.includes('This output was deleted after 30 days.'))
  equal(sent.includes('An expired listing.'), false)
})

test('a native session sends the same model request after its tool result is packed', async () => {
  try {
    let answer = 'The old listing.'
    let { session, deps, body } = await pending(answer)
    // Compare requests for equivalent transcripts, one before and one after
    // moving the shared result body.
    let requests: Parameters<Deps['model']>[0][] = []
    let model: Deps['model'] = (req) => {
      requests.push(req)
      return Promise.resolve({ id: 'done', model: req.model, items: [] })
    }
    let capture = (target: string) => react(g, target, { ...deps, model })
    await capture(session)
    let second = await pending(answer)
    equal(second.body, body)
    await archive(body)
    await capture(second.session)
    equal(requests.length, 2)
    ok(JSON.stringify(requests[0].items).includes(answer))
    let request = (
      { items, tools, model, instructions, anchor }: typeof requests[number],
    ) => ({ items, tools, model, instructions, anchor })
    equal(request(requests[1]), request(requests[0]))
  } finally {
    await host.close()
    db.close()
    Deno.removeSync(dir, { recursive: true })
  }
})
