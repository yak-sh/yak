// Where this door's calls live, and why they do not live in the caller's data.
//
// @yaks/tools records a tool call as it runs one: `call{to, args}` before,
// `result{call}` after. Every other host keeps that record in the graph the
// tools work on, and is right to: a call is a fact worth keeping. This door
// cannot. The
// graph @yaks/mcp is mounted on here is a composition over other people's app
// stores (agent.ts `reaching`) — it declares no `call` word, its `apply` routes
// every component to the app that owns it, and it runs no effect phase at all,
// so a call written there would be somebody's row in somebody's app. An app's own store (graph.ts `door`) declares no
// such word either: `call`, `result` and `tool` are not what a cookbook is
// about.
//
// So the invocation lives in a graph of its own, in memory, for the life of
// one door: the call, its result and the words a tool answered are written
// here and thrown away with the isolate. What that costs is the audit — a
// connector call leaves no trace a person can read afterwards, where a call on
// the fleet's own graph does. What it buys is that a stranger asking `about`
// writes nothing into anyone's store, and that a question is never mistaken
// for data.
//
// What a tool wrote still goes where it belongs. A bundle wearing nothing but
// invocation words is this graph's; anything else is the caller's data and is
// forwarded to the graph the tools work on, which routes each word to the app
// that owns it exactly as it always did. Nothing a read answered ever arrives
// here: @yaks/tools lands a reading tool's bookkeeping alone and hands its
// bundles straight back, so a query is never a patch of the rows it found.
//
// It speaks the invocation and the stamps on it, since nothing else is ever
// written here, so its vocabulary is loaded once per isolate and not once per
// door. The platform diagnostic fields on `exception` remain intact.

import type { AdmitOpts, Bundle, Graph } from '@yaks/graph'
import { comps } from '@yaks/graph/bundle'
import { applyOptions, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab, type PropSchema, type VocabDoc } from '@yaks/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { spineDoc } from '@yaks/kernel/vocab'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { sessionDoc } from '@yaks/session/vocab'
import { appKeywords } from '@yaks/store/manifest-words'
import { writeSpace } from '@yaks/store/store-reach'

/** The words an invocation is made of, which stay in the ledger: every
 * component @yaks/tools declares, and who was heard asking. */
let INVOCATION = new Set([
  ...Object.entries(toolsDoc.$defs!).filter(([, def]) => def.component)
    .map(([name]) => name),
  'heard',
])

/** The diagnostic word the ledger widens. */
let SHARED = ['exception']

// A document without the words the ledger declares itself.
let without = (doc: VocabDoc, names: string[]): VocabDoc => ({
  ...doc,
  $defs: Object.fromEntries(
    Object.entries(doc.$defs ?? {}).filter(([name]) => !names.includes(name)),
  ),
})

// A property of a shared word as the ledger takes it: plainly, whoever wrote
// it. The platform's own are `stamped` — the server writes them, a client may
// not — and an untrusted landing would drop exactly the values a read came back
// with, so here they are ordinary properties on an ordinary in-memory row.
let told = (props: Record<string, PropSchema>): PropSchema => ({
  component: true,
  type: 'object',
  properties: props,
})

// The diagnostic fields returned by an app stay intact in the ledger: every
// property @yaks/tools gives `exception`, taken plainly.
let plain = ({ stamped: _, ...prop }: PropSchema): PropSchema => prop
let both: Record<string, PropSchema> = {
  exception: told(
    Object.fromEntries(
      Object.entries(toolsDoc.$defs!.exception.properties!).map((
        [name, prop],
      ) => [name, plain(prop)]),
    ),
  ),
}

// The ledger's whole vocabulary: @yaks/tools' own words and rules, with the
// diagnostic fields kept intact, over the core
// stamps — a call's `created{by, via}` is who asked, and the tool runs as them
// (@yaks/graph `who`).
let VOCAB = loadVocab([spineDoc, provenanceDoc, {
  title: 'invocation',
  $defs: {
    ...without(toolsDoc, SHARED).$defs,
    ...both,
    heard: sessionDoc.$defs!.heard,
  },
}], appKeywords)

// Is this bundle the invocation's own? A bundle that says nothing at all — a
// bare delete — is the caller's, since what it deletes is their data. An
// explicit graph write is theirs too, even when it only carries content.
let mine = (b: Bundle): boolean => {
  let said = comps(b)
  return !('$app' in b || writeSpace in b) && said.length > 0 &&
    said.every(([name]) => INVOCATION.has(name))
}

/**
 * One door's call ledger: an in-memory graph speaking the invocation, for
 * @yaks/mcp to record its calls in (`Options.calls`). What a tool wrote passes
 * through to `host`.
 */
export let ledger = (host: Graph, records?: Graph): Graph => {
  let self = records ?? graph({ vocab: VOCAB, storage: ram(VOCAB) })
  let passing = async (
    method: 'apply' | 'admit',
    bundles: Bundle[],
    opts?: AdmitOpts,
  ) => {
    applyOptions(opts, method == 'admit')
    let batch = (Array.isArray(bundles) ? bundles : [bundles]) as Bundle[]
    let here = batch.filter(mine)
    let there = batch.filter((b) => !mine(b))
    // A receipt is worded from the whole batch as applied, the data `host`
    // wrote included, and written with the bookkeeping it describes.
    let { receipt, ...rest } = opts ?? {}
    let sent = there.length ? await host[method](there, rest) : []
    let kept = here.length
      ? await self[method](here, {
        ...rest,
        ...receipt
          ? { receipt: (applied: Bundle[]) => receipt([...sent, ...applied]) }
          : {},
      })
      : []
    return [...sent, ...kept]
  }
  let door: Graph = {
    ...self,
    use: (plugin) => (self.use(plugin), door),
    // The caller's data first, the invocation's bookkeeping after. Two
    // stores are two transactions — nothing can make one batch of them — so
    // the order is what decides how a half-landed batch reads: a write the
    // store refuses takes the whole apply with it before a `result` or an
    // `execution{done}` has been written, which is what lets the runner
    // record the refusal as this call's failure. The other way round, a
    // refusal was already a success by the time it was raised. A check is a
    // check on both sides: dropped, it would keep what it was only checking.
    apply: (bundles, opts) => passing('apply', bundles, opts),
    admit: (bundles, opts) => passing('admit', bundles, opts),
  }
  return door
}
