// Input fingerprints and definition fingerprints are independent. A run key
// identifies one attempt; definition edits never invalidate an input fingerprint.
// Nested collections change the key without changing the build's identity.

import type { Binding, Bundle, Comp, Eid } from '@yaks/graph'
import { sha256 } from '@yaks/graph/sha256'
import type { Wiring } from './answer.ts'

export { content } from '@yaks/kernel'

// The keys builds and their takes are found again by (@yaks/key), each
// naming what a row is the build or output of.
export let BUILD_OF = 'build_of'
export let OUTPUT_OF = 'output_of'

/** What a build's key says: whose build it is, of which variant, for which
 * outer tuple (`match`, as JSON). Nested collections never enter it. */
export let buildOf = (builder: Eid, match: string, variant = 'main'): string =>
  `${builder}/${variant}/${match}`

/** What one take's key says: build, slot and producing call. */
export let outputOf = (build: Eid, slot: string, call: Eid): string =>
  `${build}/${slot}/${call}`

// Graph admission fills absent component properties with null. Those stored
// blanks have the same meaning as omission in an authored definition.
let details = (using: unknown): [string, unknown][] =>
  using != null && typeof using == 'object' && !Array.isArray(using)
    ? Object.entries(using).filter(([, value]) => value != null)
      .toSorted(([a], [b]) => a.localeCompare(b))
    : []

// Older frozen calls stored each bracket as its member array. The transcript
// stays immutable; readers use the same members through either encoding.
export let membersOf = (
  group: NonNullable<Binding['collections']>[number],
): Binding[] => Array.isArray(group) ? group : group.members

let tree = (binding: Binding): unknown => [
  binding.entities,
  Object.entries(binding.vars).toSorted(([a], [b]) => a.localeCompare(b)),
  (binding.collections ?? []).map((group) =>
    membersOf(group).map(tree)
      .toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  ),
]

/** The values a builder's `per` names, in its order. A name the query does not
 * bind is a definition that cannot be read, so it throws as one. */
export let perOf = (binding: Binding, per: string[]): unknown[] =>
  per.map((name) => {
    if (!Object.hasOwn(binding.vars, name)) {
      throw new SyntaxError(`builder.per names $${name}, unbound by its query`)
    }
    return binding.vars[name] ?? null
  })

/** What a build is one of, as JSON: its outer entities or, for a builder with
 * `per`, the values `per` names, whichever entities hold them. */
export let matchOf = (binding: Binding, per?: string[] | null): string =>
  JSON.stringify(per?.length ? perOf(binding, per) : binding.entities)

// A tool receives the frozen binding, not the rest of its entities. Hash only
// those values, so gameplay and bookkeeping cannot redo unrelated work. With
// `per`, only its values are hashed: another entity holding the same ones is
// the same input.
export let inputKey = (binding: Binding, per?: string[] | null): string =>
  `binding:${
    sha256(JSON.stringify(per?.length ? perOf(binding, per) : tree(binding)))
  }`

/** What a definition is made with beyond its builder row: the template,
 * using and sending a call overrides, and the sandbox image a shell job runs
 * in, as its host names it. */
export type Overrides = {
  template?: string
  using?: Record<string, unknown>
  sending?: Record<string, unknown>
  image?: string
}

// A shell job is what its sandbox runs: its command, setup, files and bounds,
// in the image its host names. A builder without one adds nothing here, so no
// existing definition changes.
let shellJob = (job: Comp, image = ''): unknown[] => [
  image,
  job.command ?? null,
  job.setup ?? null,
  details(job.files),
  job.timeout ?? null,
  job.bytes ?? null,
]

export let definitionKey = (
  builder: Bundle,
  tool: Bundle,
  o: Overrides = {},
): string => {
  let definition = builder.builder as
    | { to?: string; wiring?: Wiring }
    | undefined
  let wiring = details(definition?.wiring).map((
    [slot, refs],
  ) => [slot, details(refs)])
  let job = builder.shell_job as Comp | undefined
  return sha256(JSON.stringify([
    o.template ?? (builder.content as { body?: string } | undefined)?.body ??
      '',
    details(o.using ?? builder.using ?? {}),
    details(o.sending ?? builder.sending ?? {}),
    definition?.to,
    (tool.tool as { revision?: string }).revision ?? '',
    ...wiring.length ? [wiring] : [],
    ...job ? [shellJob(job, o.image)] : [],
  ]))
}

/** An attempt key. A nonce also distinguishes deliberate identical rerolls. */
export let key = (
  builder: Bundle,
  tool: Bundle,
  binding: Binding,
  o: Overrides = {},
  nonce = '',
): string =>
  sha256(JSON.stringify([
    definitionKey(builder, tool, o),
    inputKey(binding, (builder.builder as Comp | undefined)?.per as string[]),
    nonce,
  ]))
