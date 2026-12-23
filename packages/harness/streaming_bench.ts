/** Isolated synthetic comparison; not a live provider benchmark.
 * deno run -A packages/harness/streaming_bench.ts */

import { graph, transient } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { subscriptions } from '@yaks/api'
import { type Samples, stopwatch } from '@yaks/benchmark'
import { standaloneMain } from '../../bench/standalone-main.ts'

/** Live writes whose time is averaged into one sample. One live write takes a
 * few milliseconds, which a shared box swings by about 2x from run to run; the
 * average of many writes is steady enough to judge. The sample stays one write
 * long in milliseconds, so it stays comparable with the banked reference. */
const WRITES = 20

export async function measure(
  _args: string[] = [],
): Promise<Record<string, Samples>> {
  let results: Record<string, Samples> = {}
  const vocab = loadVocab([{
    $defs: {
      doc: {
        component: true,
        properties: { body: { type: 'string' } },
      },
    },
  }])
  for (const live of [false, true]) {
    const g = graph({ vocab, storage: ram(vocab) })
    await g.apply([{ entity: { eid: 'd' }, doc: { body: '' } }])
    let writes = 0, bytes = 0, frames = 0
    g.use({
      name: 'counter',
      hooks: {
        effect: (b) => {
          writes++
          return b
        },
      },
    })
    const subs = subscriptions(g)
    await subs.open(
      (frame) => {
        bytes += JSON.stringify(frame).length
        frames++
      },
      'd',
      '.doc',
    )
    const count = 2000, text = 'abcdefghij'
    const cycles = live ? WRITES : 1
    let value = 0, cpu = 0
    for (let r = 0; r < cycles; r++) {
      // Each live write starts from an empty body, so every sample writes alike.
      if (live && r) {
        await g.apply([{ entity: { eid: 'd' }, doc: { body: '' } }])
      }
      const took = stopwatch()
      if (live) {
        const writer = await transient(g).begin(
          'd',
          'doc',
          'body',
          `stream-${r}`,
        )
        for (let i = 0; i < count; i++) writer.append(text)
        await writer.commit()
      } else {
        for (let i = 0; i < count; i++) {
          await g.apply([{
            entity: { eid: 'd' },
            doc: { body: text.repeat(i + 1) },
          }])
        }
      }
      await Promise.resolve()
      const span = took()
      value += span.value
      cpu += span.cpu
    }
    results[live ? 'transient' : 'apply'] = {
      value: value / cycles,
      cpu: cpu / cycles,
      source: 'batch',
      counts: {
        deltas: count * cycles,
        characters: count * text.length * cycles,
        writes,
        frames,
        serializedCharacters: bytes,
      },
    }
  }
  return results
}

if (import.meta.main) {
  await standaloneMain('harness-streaming')
}
