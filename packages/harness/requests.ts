// Two consecutive model requests side by side: whether the later begins with
// the earlier, as a provider's prompt cache needs, and the first item that
// differs where it does not.
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import type { Blobs } from '@yaks/blob'
import { outputView } from '@yaks/context'
import type { Item } from '@yaks/model'
import {
  compactedContext,
  lines,
  project,
  seqOf,
  transcript,
} from '@yaks/session'
import { imageContext } from './artifact_tools.ts'
import { inputText, senders } from './input_text.ts'

let comp = (b: Bundle | undefined, name: string) => (b?.[name] ?? {}) as Comp

/** One request: its ask's seq, when it was asked, and the input tokens the
 * provider counted and found cached. */
export type Sent = {
  seq: number
  at: string
  input_tokens: number | null
  cached_tokens: number | null
  items: number
}

/** How a request follows the one before it. `changed` is absent where the
 * later request begins with every item of the earlier. */
export type Compared = {
  before: Sent
  after: Sent
  changed?: { item: number; before: string; after: string | null }
}

// An item as the words compared: a file by its size, never its bytes.
let said = (item: Item): string =>
  JSON.stringify(
    'bytes' in item ? { ...item, bytes: item.bytes.byteLength } : item,
  )

/** The transcript as `ask` read it: the lines up to the one it was sent
 * through, and only the archive marks made before it. */
export let readBy = (entries: Bundle[], ask: Bundle): Bundle[] => {
  let through = entries.find((b) => b.entity.eid == comp(ask, 'ask').through)
  let end = seqOf(through ?? ask)
  let at = String(comp(ask, 'created').at)
  return entries.filter((b) => seqOf(b) <= end).map((b) => {
    if (!b.archived || String(comp(b, 'archived').at ?? '') <= at) return b
    let { archived: _, ...kept } = b
    return kept as Bundle
  })
}

/**
 * The request a session's ask at `at` (its newest where none is given) sent,
 * beside the one before it. Both conversations are built again from the
 * transcript by the code running now, so a change of wording between two
 * releases does not show, nor do files a person attached or what a cold turn
 * left out (`ask.elided_before`).
 */
export let compared = async (
  g: Graph,
  session: Eid,
  at?: number,
  blobs?: Blobs,
): Promise<Compared> => {
  let entries = await transcript(g, session)
  let asks = entries.filter((b) =>
    b.ask && b.usage && comp(b, 'entry').session == session
  )
  let i = at == null ? asks.length - 1 : asks.findIndex((b) => seqOf(b) == at)
  if (i < 1) {
    throw new Refused(
      at == null
        ? 'This session has not made two requests'
        : `No request at ${at} follows another; requests are at ${
          asks.slice(1).map(seqOf).join(', ') || 'none'
        }`,
    )
  }
  let targets = [
    ...new Set(
      entries.flatMap((b) => b.call ? [String(comp(b, 'call').to)] : []),
    ),
  ]
  let tools = new Map(
    (targets.length ? await g.get(targets, ['tool']) : []).flatMap((b) =>
      b.tool
        ? [
          [b.entity.eid, {
            name: String(comp(b, 'tool').name),
            description: '',
            parameters: {},
          }] as const,
        ]
        : []
    ),
  )
  let names = await senders(g, entries)
  // A long result's view names the copy its request kept; looking keeps none.
  let looking: Graph = { ...g, apply: () => Promise.resolve([]) }
  let items = async (ask: Bundle) => {
    let read = readBy(entries, ask)
    let window = lines(compactedContext(read))
    let results = new Map(
      await Promise.all(
        window.filter((b) => b.result).map(async (b) =>
          [b.entity.eid, await outputView(looking, b)] as const
        ),
      ),
    )
    return project(read, window, tools, {
      session,
      results,
      media: await imageContext(g, window, read, blobs),
      inputText: inputText(read, names),
      resultUpdatesAsUser: true,
    }).map(said)
  }
  let sent = (ask: Bundle, items: string[]): Sent => ({
    seq: seqOf(ask),
    at: String(comp(ask, 'created').at),
    input_tokens: comp(ask, 'usage').input_tokens as number ?? null,
    cached_tokens: comp(ask, 'usage').cached_tokens as number ?? null,
    items: items.length,
  })
  let before = await items(asks[i - 1])
  let after = await items(asks[i])
  let item = before.findIndex((x, n) => x != after[n])
  return {
    before: sent(asks[i - 1], before),
    after: sent(asks[i], after),
    ...item < 0 ? {} : {
      changed: { item, before: before[item], after: after[item] ?? null },
    },
  }
}
