// Two asks given back to back are both in a fork's frozen prefix, so a fork
// for the earlier one names its words and takes that ask, and its answer
// goes back to that message. A fork that names none takes the latest.
import { line } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'
import { sessionTools } from './children.ts'
import { textOf } from './state.ts'
import { pages, transcriptGraph } from './testing.ts'

let g = transcriptGraph(pages)
let [fork] = sessionTools(g, { forkLatest: true })
let rename = 'Rename my Card Box app to Flash Cards.'
let piper = 'Add John Piper to Church History.'

let forkFor = async (session: string, ask?: string) => {
  let at = (n: number, b: object): Bundle => ({
    entity: { eid: `${session}:${n}` },
    entry: { session, seq: n },
    ...b,
  })
  let entries = [
    at(1, { content: { body: rename } }),
    at(2, { content: { body: piper } }),
    at(3, { ask: { through: `${session}:2` } }),
    at(4, {
      call: { name: 'fork', id: 'f', args: {}, source: `${session}:3` },
    }),
  ]
  await g.apply([{ entity: { eid: session }, session: {} }, ...entries], {
    trusted: true,
  })
  let started = String(
    await fork.run({ title: 'Do it', ...ask ? { ask } : {} }, {
      session,
      call: entries[3],
      entries: () => Promise.resolve(entries),
    }),
  )
  let child = started.match(/Fork (\S+) started/)![1]
  let [row] = await g.get([child], ['fork'])
  let [input] = await g.read(line`.entry.session=${child}&.content&*`)
  return {
    request: (row.fork as Comp).request,
    input: textOf(input),
    asked: (eid: number) => `${session}:${eid}`,
  }
}

test('a fork named for the earlier of two waiting asks takes that ask', async () => {
  let named = await forkFor('two-asks', rename)
  equal(named.request, named.asked(1))
  equal(named.input.endsWith(rename), true)
  equal(named.input.includes(piper), false)
})

test('a fork that names no ask takes the latest message', async () => {
  let latest = await forkFor('latest-ask')
  equal(latest.request, latest.asked(2))
  equal(latest.input.includes('the latest message'), true)
})
