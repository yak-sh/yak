// A helper started for a session from outside its turn (`spawnChild`) is given
// that session's shared prompts and model selection, and starting it loads no
// more of a long conversation than of a short one.
import { line } from '@yaks/query'
import { type Bundle, type Comp, graph, identityEid } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { storage } from '@yaks/sqlite'
import { equal, ok, test } from '@yaks/testing'
import { archetypeDoc } from '@yaks/archetype/vocab'
import { contextDoc } from '@yaks/context'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { modelDoc } from '@yaks/model'
import { toolsDoc } from '@yaks/tools/vocab'
import { effectDoc } from '@yaks/effects'
import { mem } from '../sqlite/testing.ts'
import { spawnChild } from './children.ts'
import { sessionDoc } from './comp.ts'
import { sessions } from './plugin.ts'
import { sessionDerived } from './status.ts'

let vocab = loadVocab(
  [
    sessionDoc,
    toolsDoc,
    modelDoc,
    contextDoc,
    effectDoc,
    kernelDoc,
    archetypeDoc,
  ],
  [kernelKeywords],
)
let s = storage(mem(), vocab, { derived: sessionDerived(vocab) })
s.install()
let g = graph({ storage: s, vocab, plugins: [sessions()] })

// What the graph answers, by its size as JSON.
let loaded = 0
for (let door of ['read', 'rows', 'get'] as const) {
  let through = g[door].bind(g) as (...a: unknown[]) => unknown
  ;(g as unknown as Record<string, unknown>)[door] = async (
    ...a: unknown[]
  ) => {
    let found = await through(...a)
    loaded += JSON.stringify(found).length
    return found
  }
}

let M = identityEid('model', ['fake'])
let WORDS = 'word '.repeat(400)

// A settled conversation of `turns` asks and replies, its selection and its
// shared prompt on its first lines.
let talk = (session: string, turns: number): Bundle[] => {
  let seq = 0
  let said = (parts: Record<string, unknown>): Bundle => ({
    entity: { eid: `${session}.${++seq}` },
    entry: { session, seq },
    ...parts,
  })
  return [
    { entity: { eid: session }, session: {} },
    said({ prompt: { scope: 'shared' }, content: { body: 'The rules.' } }),
    said({ content: { body: 'go' }, using: { model: M, effort: 'low' } }),
    ...Array.from({ length: turns }, () => {
      let input = said({ content: { body: WORDS } })
      let ask = said({ ask: { to: M, through: input.entity.eid } })
      let reply = said({
        output: { source: ask.entity.eid },
        content: { body: WORDS },
      })
      return [input, ask, reply]
    }).flat(),
  ]
}
await s.tx((tx) =>
  tx.patch([
    { entity: { eid: M }, model: { name: 'fake' } },
    ...talk('short', 100),
    ...talk('long', 1000),
  ])
)

let start = async (session: string) => {
  let before = loaded
  let child = await spawnChild(g, session, { prompt: 'Check the app' })
  let bytes = loaded - before
  return {
    bytes,
    lines: await g.read(line`.entry.session=${child}&.order=entry.seq&*`),
  }
}
let short = await start('short'), long = await start('long')

test('a helper started from outside has the shared prompt and the selection in force', () => {
  for (let { lines } of [short, long]) {
    equal(
      lines.map((b) => (b.content as Comp).body),
      ['The rules.', 'Check the app'],
    )
    let { model, effort } = lines[1].using as Comp
    equal({ model, effort }, { model: M, effort: 'low' })
  }
})

test('starting a helper loads no more of a long conversation than of a short one', () => {
  ok(
    long.bytes < short.bytes * 1.2,
    `${long.bytes} bytes of the long one, ${short.bytes} of the short`,
  )
})
