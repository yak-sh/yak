/**
 * The directory's sign-in rules (./graph.ts) over a graph holding a test's
 * rows, behind a `Meta` that counts its trips, and a person signed in.
 *
 * @module
 */
import { type Bundle, graph, type Taken } from '@yaks/graph'
import { ram } from '@yaks/ram'
import type { Meta } from '@yaks/store/meta'
import { plugins } from './graph.ts'
import { bare } from '@yaks/store/lent'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { type Signin, signinLine } from './signin.ts'
import { docs as docDocs } from '@yaks/doc/vocab'
import { docs as edgeDocs } from '@yaks/edge/vocab'
import { docs as keyDocs } from '@yaks/key/vocab'
import { memberDoc } from '@yaks/member/vocab'
import { phoneDoc } from '@yaks/phone/vocab'
import { kernelDoc } from '@yaks/kernel/vocab'
import { platformDoc } from '@yaks/platform/vocab'
import { docs as provenanceDocs } from '@yaks/provenance/vocab'
import directoryJson from '@yaks/platform/vocab/directory.vocab.json' with {
  type: 'json',
}
import { loadVocab, pick, type VocabDoc } from '@yaks/vocab'
import { sign } from './token.ts'
import { docs } from './vocab.ts'

let vocab = loadVocab([
  // What the directory's `person` extends.
  { $defs: { person: { component: true, type: 'object' } } },
  ...docDocs,
  ...edgeDocs,
  ...provenanceDocs,
  ...keyDocs,
  pick(kernelDoc, ['cancelled', 'completed', 'worked']),
  platformDoc,
  directoryJson as VocabDoc,
  memberDoc,
  phoneDoc,
  ...docs,
])

export let held = async (rows: Bundle[], now = () => Date.now()) => {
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

export let SECRET = 'a probe secret'

export let ADA = 'a0000000-0000-4000-8000-0000000000ad'

/** Ada as the directory's door hears an owner. */
export let ADA_OWNS = { 'x-yak-person': ADA, 'x-yak-role': 'owner' }

/** A signed-in person's cookie, as the browser carries it. */
export let as = async (person: string) =>
  `yak_session=${await sign(
    { person, space: null, exp: Date.now() + 60_000 },
    SECRET,
  )}`
