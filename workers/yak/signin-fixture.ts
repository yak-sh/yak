// The directory's sign-in rules (@yaks/platform/signin-graph) over a graph holding
// a test's rows, behind a Meta that counts its trips, for a test of what
// signin.ts asks of the store.
import { type Bundle, graph, type Taken } from '@yaks/graph'
import { ram } from '@yaks/ram'
import type { Meta } from '@yaks/platform/meta'
import { platformVocab } from './vocab.ts'
import { plugins } from '@yaks/platform/signin-graph'
import { bare } from '@yaks/platform/lent'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { type Signin, signinLine } from '@yaks/platform/signin'

export let held = async (rows: Bundle[], now = () => Date.now()) => {
  let vocab = platformVocab()
  let storage = ram(vocab)
  await graph({ storage, vocab }).apply(rows, { trusted: true })
  let options = { store: { ...bare(PLATFORM_STORE, {}), now } }
  let g = graph({ storage, vocab, plugins: plugins(undefined, options) })
  let trips = 0
  let at: Meta = {
    query: async (q) => (trips++, await g.read(q as Taken)),
    apply: async (bundles) => (
      trips++, await g.apply(bundles, { trusted: true })
    ),
  }
  let read = async (address: string) =>
    (await g.read(signinLine(address))) as unknown as Signin[]
  return {
    at,
    graph: g,
    trips: () => trips,
    rows: read,
    tries: async (address: string) =>
      (await read(address)).map((r) => r.signin.tries),
  }
}
