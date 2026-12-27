// A write takes a serving fence only for what an authorization reads, over a
// graph in memory and a host that hands out revisions.
import { applyOptions, type Bundle, graph } from '@yaks/graph'
import { hook } from '@yaks/graph/plugin'
import type { ServingCopyDoor } from '@yaks/durable-object/directory-copy'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab, metaDoc } from '@yaks/vocab'
import { fenceKeywords } from './fencing.ts'
import { appFence, directoryFence, fenceScope } from './fenced-graph.ts'

let text = { name: { type: 'string' } }
let word = (fence?: string) => ({
  component: true,
  type: 'object',
  properties: text,
  ...fence ? { fence } : {},
})
let vocab = loadVocab([metaDoc, {
  $defs: { used: word('none'), cost: word('keep'), member: word() },
}], [fenceKeywords])

let row = (eid: string, rest: object): Bundle => ({ entity: { eid }, ...rest })

// A graph whose rule, when `marks`, writes a member beside each receipt.
let stand = (
  kind: 'directory' | 'app',
  { copied = true, marks = false } = {},
) => {
  let raised: { name: string; standing: boolean }[] = []
  let kept: number[] = []
  let revision = 0
  let copy = {} as ServingCopyDoor
  let host = {
    scope: fenceScope(),
    copy: () => copied ? copy : undefined,
    fenced: async (
      _copy: ServingCopyDoor,
      write: (at: number) => Bundle[] | Promise<Bundle[]>,
      name: string,
      standing = false,
    ) => {
      raised.push({ name, standing })
      return await write(++revision)
    },
    committed: () => kept.at(-1) ?? 0,
    commit: (at: number) => void kept.push(at),
  }
  let fence = kind == 'app'
    ? appFence(vocab, host)
    : directoryFence(vocab, { ...host, decides: ['$own'] })
  let g = graph({
    vocab,
    storage: ram(vocab),
    plugins: [
      fence.plugin,
      ...marks
        ? [{
          name: 'marks',
          authorize: hook(['used'], (bundles: Bundle[]) => [
            ...bundles,
            row('marked', { member: { name: 'by a rule' } }),
          ]),
        }]
        : [],
    ],
  })
  let apply = g.apply
  g.apply = (bundles, opts) => {
    applyOptions(opts)
    return fence.apply(g, bundles, opts, () => apply(bundles, opts))
  }
  return { g, raised, kept }
}

test('a directory write no authorization reads raises no fence', async () => {
  let { g, raised, kept } = stand('directory')
  await g.apply([row('a', { used: { name: 'x' } })])
  equal([raised, kept], [[], []])
  equal((await g.get(['a']))[0].used, { name: 'x' })
})

test('a directory write is fenced by whether it may withdraw access', async () => {
  let { g, raised, kept } = stand('directory')
  await g.apply([row('a', { member: { name: 'x' } })])
  await g.apply([row('b', { cost: { name: 'x' } })])
  equal(raised, [
    { name: 'apply member', standing: false },
    { name: 'apply cost', standing: true },
  ])
  equal(kept, [1, 2])
})

test('a write that commits more than it names is run again under a fence', async () => {
  let { g, raised, kept } = stand('directory', { marks: true })
  await g.apply([row('a', { used: { name: 'x' } })])
  equal(raised, [{ name: 'apply used', standing: false }])
  equal(kept, [1])
  equal((await g.get(['marked']))[0].member, { name: 'by a rule' })
})

test('a directory write that says what is stored raises no fence', async () => {
  let { g, raised } = stand('directory')
  await g.apply([row('a', { member: { name: 'x' } })])
  await g.apply([row('a', { member: { name: 'x' } })])
  equal(raised.length, 1)
})

test('a directory delete is fenced by what the entity holds', async () => {
  let { g, raised } = stand('directory')
  await g.apply([row('a', { used: { name: 'x' } })])
  await g.apply([row('a', { $delete: true })])
  equal(raised, [])
  await g.apply([row('b', { member: { name: 'x' } })])
  await g.apply([row('b', { $delete: true })])
  equal(raised.map((r) => r.name), ['apply member', 'apply $delete'])
})

test('every app write is fenced once the app has a copy, and none in a dry run', async () => {
  let { g, raised, kept } = stand('app')
  await g.apply([row('a', { used: { name: 'x' } })], { check: true })
  equal(raised, [])
  await g.apply([row('a', { used: { name: 'x' } })])
  equal([raised.length, kept], [1, [1]])
  let bare = stand('app', { copied: false })
  await bare.g.apply([row('a', { used: { name: 'x' } })])
  equal([bare.raised, bare.kept], [[], []])
})
