// A persona a checkout ships as files, kept in the graph by persona_shipped:
// worn as the files say it under the eids its key derives, a change to the
// files reaching the graph on the next poll, and a set of files `shipped`
// refuses reported once while the graph keeps what it last said.

import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { derivedEid } from '@yaks/graph/identity'
import { join } from 'node:path'
import { shippedEffects } from './shipped-effects.ts'
import { wear } from './worn.ts'
import { voice } from './voice.ts'
import { held, said, world } from './testing.ts'

let file = (meta: string, body: string) => `---\n${meta}\n---\n\n${body}\n`
let BASE = file(
  'persona: {}\ndoc:\n  title: Helper\ncontains: [tone]',
  'Help.',
)
let tone = (body: string) => file('doc:\n  title: Tone', body)

// Runs persona_shipped over a checkout whose files each step writes before a
// poll, and says what the persona wore after each poll and what was reported.
let run = async (steps: Record<string, string>[]) => {
  let root = await Deno.makeTempDir()
  let dir = join(root, 'persona')
  await Deno.mkdir(dir)
  let write = async (files: Record<string, string>) => {
    for (let [n, text] of Object.entries(files)) {
      await Deno.writeTextFile(join(dir, n), text)
    }
  }
  let g = world()
  let stop = new AbortController()
  let worn: string[] = []
  let reported: string[] = []
  let wearing = async () => {
    let w = await wear(held(g), said)(derivedEid('helper|base'))
    worn.push(w ? voice(said)(w) : '')
  }
  let [first, ...rest] = steps
  await write(first)
  let fx = shippedEffects(
    {
      graph: g,
      stopping: stop.signal,
      report: (e) => void reported.push(String(e)),
    },
    { shipped: [{ dir: 'persona', key: 'helper' }] },
    {
      roots: () => Promise.resolve([root]),
      pause: async () => {
        await wearing()
        let next = rest.shift()
        if (next) await write(next)
        else stop.abort()
      },
    },
  )
  try {
    await fx.persona_shipped!({} as never, {} as never, () => {
      throw new Error('unused')
    })
  } finally {
    await Deno.remove(root, { recursive: true })
  }
  return { worn, reported }
}

test('a shipped persona is kept as its files say it', async () => {
  let { worn } = await run([{ 'base.md': BASE, 'tone.md': tone('Be brief.') }])
  assertEquals(worn.length, 1)
  assertEquals(worn[0].includes('Help.'), true)
  assertEquals(worn[0].includes('Be brief.'), true)
})

test('a change to the files reaches the graph on the next poll', async () => {
  let { worn } = await run([
    { 'base.md': BASE, 'tone.md': tone('Be brief.') },
    { 'tone.md': tone('Be kind.') },
  ])
  assertEquals(worn[1].includes('Be kind.'), true)
  assertEquals(worn[1].includes('Be brief.'), false)
})

test('a refused set is reported once and the graph keeps its last', async () => {
  let { worn, reported } = await run([
    { 'base.md': BASE, 'tone.md': tone('Be brief.') },
    { 'loose.md': tone('Nobody lists me.') },
    {},
  ])
  assertEquals(reported.length, 1)
  assertEquals(reported[0].includes('loose'), true)
  assertEquals(worn.every((w) => w.includes('Be brief.')), true)
})

test('no shipped persona, no effect', () => {
  assertEquals(shippedEffects({ graph: world() }, {}), {})
})
