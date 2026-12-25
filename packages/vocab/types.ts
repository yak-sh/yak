// The types @yaks/vocab returns. A vocabulary is authored as JSON Schema
// (2020-12) plus the yaks keywords; this module names the parts a loaded
// document is read back as, so a downstream storage binder (@yaks/sql) never
// reads a raw schema — it reads a `Prop`, a `Hop`, a `Kind`.
//
// Nothing here is application-specific: `Death`, `Scalar`, and the keyword
// names describe the format, and any set of components is one instance of it.

import type { Sync } from './lifetime.ts'
import type { NumericConstraint } from './constraints.ts'
import type { KindDecl } from './kinds.ts'

// What the cascading delete (@yaks/graph cascade.ts) does to a reference
// property when its target entity is deleted. These four values are the whole
// set — a reference that declares none is rejected, so an undeclared behavior
// cannot exist.
//   cascade  the referencing entity is deleted with the target
//   detach   the property is set null and clients are told about it
//   release  the row is deleted but its entity lives (a tag whose existence IS
//            the reference)
//   keep     the reference stands as history (no FK; the tombstone is the mark)
export type Death = 'cascade' | 'detach' | 'release' | 'keep'

// The scalar type names a property reconstructs to — a compact type set
// recovered from native JSON Schema (`type` + `format`):
//   text   string, no format          number  number
//   time   string, format:date-time   priority number, format:priority
//   url    string, format:uri         bool    boolean
//   query  string, format:query       json    string, format:json
//   jsonb  object, array, or a union of types: a JSON value, kept as one
//
// `json` is JSON text in a string; `jsonb` is the value itself, written and
// read back as JSON and stored in SQLite's binary JSON.
//
// Where a string property keeps its value is a separate question, and not this
// format's: @yaks/blob owns the `store` keyword and answers it.
export type Scalar =
  | 'text'
  | 'number'
  | 'priority'
  | 'bool'
  | 'query'
  | 'json'
  | 'jsonb'
  | 'binary'
  | 'time'
  | 'url'

// One property, read back. `category` is the coarse kind a storage binder
// switches on; `scalar` refines a scalar property to its type name;
// `values`/`ref` carry the closed set or the referenced entity kind. `affinity`
// and `fk` are the two answers a SQLite lowering needs and nothing else has to
// recompute.
export type Prop = {
  comp: string
  prop: string
  /** the property's identity: the UUID its schema's `$id` gives, absent for
   * a property that has none yet */
  id?: string
  /** what the property means, as its schema describes it — the text a schema
   * listing hands an agent, so a property is not read off its name alone */
  description?: string
  category: 'scalar' | 'enum' | 'ref'
  scalar?: Scalar
  values?: (string | number)[] // enum members
  /** the JSON types a `jsonb` property holds, as declared (`['object']`,
   * `['string', 'array']`) */
  types?: string[]
  aliases?: Record<string, string> // input forms → a member
  ref?: string // the entity kind a reference names ('entity' = any)
  death?: Death
  /** on a reference: the entity carrying it is a part of the one it names, so
   * a search finds the whole by what its parts hold (`parts`) */
  part: boolean
  /** on a reference: its target exists only while something points at it so
   * (@yaks/graph sustain.ts, `sustainers`) */
  sustains: boolean
  stamped: boolean // the server owns it: clients read it, never write it
  /** this text property is full-text indexed, so a bare word in a query
   * matches it (@yaks/fts builds the index). A property nobody declares is
   * never searched. */
  search: boolean
  /** this text property keeps a substring index, so a `~=` contains-test on
   * it is answered from the index (@yaks/fts builds it) */
  contains: boolean | 'property'
  /** this text property is prose a person reads, as Markdown: an eid it holds
   * is drawn for its reader as the entity's id or short handle
   * (@yaks/markdown `drawn`), never as a whole uuid, and an id typed in it is
   * stored as the eid it names (@yaks/graph `Graph.prose`). A list names the
   * components an entity carries for its text to be stored so: on any other,
   * the text is a record kept as written (a transcript, a mirrored file), and
   * is only drawn */
  prose: boolean | string[]
  /** derived, never stored: no column holds it and nobody writes it, but a
   * reader still sees it (a query-only rank, an aggregate, a derived status) */
  computed: boolean
  /** On a computed property: other components it reads. A `comp.ref` names
   * the reference back to this property’s entity, so subscribers can refresh
   * that entity alone. `[]` means its own entity; absent means anything. */
  reads?: string[]
  /** this property is what the entity's own id is derived from — see the
   * `identity` keyword and `Vocab.identity` */
  identity: boolean
  affinity: 'text' | 'real' | 'integer' | 'blob' // the SQLite column affinity it stores as
  fk: boolean // a reference carrying a foreign key to entity(id)
  /** the component's `required` list names it: a row may not hold it null */
  required: boolean
  /** what a row holds when the writer supplied nothing — see {@link Default} */
  default?: Default
  keywords: Record<string, unknown> // registered extension keywords, verbatim
}

// A property's default, from native `default`: a literal the row takes, or the
// clock — `{"now": true}` is the one value JSON has no literal for, so it is
// written as an object no scalar property could hold and never mistaken for
// one.
export type Default = { now: true } | { value: string | number | boolean }

// A component, read back: its properties split writable/stamped, its display
// facts, and whatever extension keywords a caller registered (keywords.ts) —
// copied verbatim, never interpreted here.
export type CompInfo = {
  /** the name this vocabulary holds it under: its label, or its identity
   * where two namespaces declare that label (`Vocab.word` finds either) */
  name: string
  /** its label: the key its document declares it under */
  label: string
  /** its identity: the UUID its `$defs` entry's `$id` gives, absent for a
   * component that has none yet */
  id?: string
  description?: string // what the component means, as its schema describes it
  wire: boolean // false = a component clients read but cannot write
  /** derived, never stored: no table holds it and nobody writes it — its
   * entities are rows another package keeps, read through that package's
   * backing (@yaks/sql `Backing`). Never wire-writable. */
  computed: boolean
  /** false = an entity wearing it is never embedded (@yaks/embedding) */
  embed: boolean
  /** false = an entity wearing it is found by no search (@yaks/fts,
   * @yaks/embedding) */
  found: boolean
  /** true = an entity wearing it is a one-off record, not a resource: a
   * knock, a transcript entry (@yaks/embedding `neighbours`) */
  notice: boolean
  /** false = it is bookkeeping kept about an entity, never a reason for the
   * entity to exist: one holding only these and provenance is deleted
   * (@yaks/graph cascade) */
  substantive: boolean
  /** false = the journal records no write of it (@yaks/journal) */
  journal: boolean
  /** the components whose presence on an entity keeps its writes of this one
   * out of history, where `journal` names any (`{ except: [...] }`) */
  unjournaled?: readonly string[]
  /** a value a write clears from it keeps a recoverable copy (@yaks/graph
   * trash). A component with no history keeps none unless it says so */
  trash: boolean
  kind: boolean // this comp names a display kind
  /** it records something that happened to an entity: a server-owned `at`
   * with a `by` or `via`, filled the first time it is written. A kind that is
   * a mark follows every kind it does not sort before (kindOrder). */
  mark: boolean
  /** the namespace whose document declared it, where one says */
  namespace?: Namespace
  before: string[] // kinds this kind sorts before (feeds kindOrder)
  writable: string[] // property names a client may write
  stamped: string[] // property names only the server writes
  /** who is told about a write to it — see {@link Sync} */
  sync: Sync
  /** how long one of its values lives: `forever`, `connection`, or a duration
   * (lifetime.ts `ms` reads the span out of one) */
  durable: string
  /** how often a writer's value is taken — relayed, or stored — in
   * milliseconds; `null` takes every write as it is made (lifetime.ts
   * `paced`) */
  pace: number | null
  /** the query a stored entity must match before saving its peer-relayed
   * value; `null` means no saving */
  save: string | null
  /** Query selecting rows of this component to remove; null expires nothing. */
  expire: string | null
  /** the text an entity carrying this component is found by, as `comp.prop`
   * names of another component's properties — the component's `search` list,
   * [] for most (@yaks/fts indexes it, @yaks/embedding embeds it) */
  search: string[]
  /** its computed status, where its `status` keyword declares one — see
   * {@link Ladder} */
  ladder?: Ladder
  keywords: Record<string, unknown> // registered extension keywords, verbatim
}

/** One rung of a status ladder: an entity wearing `comp` reads as `status`. */
export type Rung = { comp: string; status: string }

/** A component's computed `status`, from its `status` keyword: the first rung
 * whose component the entity wears gives the status, and an entity wearing
 * none reads as `default`. An entity without the component itself has no
 * status at all. The rungs are usually marks, but any component can be one. */
export type Ladder = { rungs: Rung[]; default: string }

// The properties an entity's own id is derived from, in the order the
// derivation reads them. Empty for the ordinary component, whose entities take
// a minted id.
export type Identity = string[]

// One index over a component's table: the properties it covers, in order, and
// whether it also promises uniqueness. Derived from the `unique`/`index`
// keywords (a property's own flag, plus the component's composite lists),
// identity, and automatic reference indexes — see `Vocab.indexes`. A partial
// index names the properties a row must hold for the index to see it
// (`present`): a unique over an optional key, where absent rows may be many and
// present ones one.
export type Index = { props: string[]; unique: boolean; present?: string[] }

// One entry of a component's composite `unique`/`index` list: the property
// names alone, or an object that also names which properties must be present.
export type Composite = string[] | { props: string[]; present?: string[] }

// One deref step of a dotted path: the component a segment landed in and the
// property it named. `.comment.target.doc.title` →
// [{comment,target},{doc,title}].
export type Hop = { comp: string; prop: string }

// A reverse association: one component's reference property, seen from the far
// side. `.reviews` on a book is the `review` rows whose `book` property points
// at it, so the association is that (comp, prop) pair under a plural name.
export type Assoc = { comp: string; prop: string }

// Which components an entity has, with no property value: all of these present,
// none of those. Both the storage binder (@yaks/sql) and the table-set cache
// (@yaks/archetype) take this type, so it lives under neither of them.
export type Presence = { all?: readonly string[]; none?: readonly string[] }

/** A vocabulary's namespace: its identity, the UUID its document's `$id`
 * gives, and its label, the package's name (`@yaks/model`) or the app's
 * address (`yourname/trip`). A label may change; the identity never does.
 * Either may be absent: a test fixture says neither, and a document written
 * before identities has a label alone. */
export type Namespace = { id?: string; label?: string }

// A vocabulary document, as authored: a JSON Schema whose `$defs` are the
// components. Loose on purpose — the meta-schema and loadVocab() are what
// validate it; this is just enough shape for the reader.
/** What a ranking reads: the components on each entity it orders (`reads`),
 * and on other entities (`across`). A ranking declared nowhere may read
 * anything. */
export type Ranking = { reads: string[]; across?: string[] }

export type VocabDoc = {
  $id?: string
  /** the last change of this format the document holds, by package
   * (./format.ts); none said means it was written before them all */
  $speaks?: Record<string, string>
  $vocabulary?: Record<string, boolean>
  title?: string
  /** instructions this vocabulary contributes to an agent's MCP handshake */
  instructions?: string
  /** its namespace's label: the package's name or the app's address, written
   * by the host that loads the document (@yaks/cli `compose`), so a reader can
   * say where each component comes from. The namespace itself is `$id`. */
  label?: string
  /** what that package is: the host writes its package.json's description here
   * beside `label`, since a package says it once, in its manifest */
  description?: string
  /** Whether a host reserves this document's names for its own declarations.
   * False lets graph-owned components share names with internal controls;
   * it does not remove those controls from composition. Omitted reserves. */
  reserved?: boolean
  /** The app's declaration and writes are scoped to its own store. */
  local?: boolean
  $defs?: Record<string, PropSchema>
  /** the kinds this document declares, by name (./kinds.ts) */
  kinds?: Record<string, KindDecl>
  /** the one-line description of each command group (noun) its tools are typed
   * under, by noun (./nouns.ts) */
  nouns?: Record<string, string>
  /** what each ranking this document's package compiles (`.order=<name>`)
   * reads, by name */
  rankings?: Record<string, Ranking>
  [k: string]: unknown
}

// One component's schema (a `$defs` entry): an object schema whose `properties`
// are its properties, plus the yaks comp-level keywords.
export type PropSchema = {
  // The identity of the word this entry declares, as `urn:uuid:…`: a
  // component's on a `$defs` entry, a property's on a property schema.
  $id?: string
  // One JSON type, or a union of them. Every property declares one.
  type?: string | string[]
  properties?: Record<string, PropSchema>
  // The shape of an array property's elements. Declared, not yet validated.
  items?: unknown
  // What a $defs entry IS. An entry carries one of these markers or it is an
  // ordinary reusable subschema — the loader creates neither a table nor a
  // tool for it.
  component?: boolean
  tool?: boolean
  rule?: boolean
  // true = this component entry adds properties to a component another document
  // declares, rather than declaring one of its own (vocab.ts `extended`).
  extends?: boolean
  // A rule declaration's own keywords: the query it matches, and the phase it
  // runs in (`rules` by default; `effect` is a rule a post-commit runner asks
  // for). `before` is shared with a kind's ordering and means the same thing —
  // what this runs before.
  match?: string
  phase?: string
  // A tool declaration's own keywords: what it is called, and its arguments.
  noun?: string
  verb?: string
  revision?: string
  input?: Record<string, PropSchema>
  // what the arguments together must satisfy: when they match `if`, `then` too
  if?: Record<string, unknown>
  then?: Record<string, unknown>
  positional?: readonly string[]
  forward?: string
  example?: string
  short?: string
  // native
  format?: string
  contentEncoding?: string
  enum?: readonly (string | number)[]
  const?: unknown
  default?: unknown
  description?: string
  // What a component, command or property is called for a person ("Address
  // line 2", not street2), and, on a property, true = its owner manages its
  // value and nobody edits it (a slug, a sort position): JSON Schema's own
  // annotations, which the store stores nothing for.
  title?: string
  readOnly?: boolean
  examples?: readonly unknown[]
  $ref?: string
  // yaks core keywords (death is loose here — a JSON import infers plain
  // string; the storable check is what rejects a value outside the four)
  ref?: string | true
  death?: string
  // On a reference: true = the entity carrying it is a part of its target.
  part?: boolean
  // On a reference: true = its target exists only while something points at
  // it through this property.
  sustains?: boolean
  // true = derived, never stored: a property no column holds, or a component
  // no table holds (its rows are another package's, read through a backing)
  computed?: boolean
  // On a component: its computed status, as an ordered map from a component
  // to the status an entity wearing it reads as, plus `default` for one
  // wearing none (./status.ts).
  status?: Record<string, string>
  // On a computed property, false leaves it out of whole-component reads.
  // A read that names the property still answers it.
  whole?: boolean
  // On a computed property: the components on other entities it reads.
  reads?: string[]
  stamped?: boolean
  /** Opt in to full JSON Schema validation by a graph's schema plugin. */
  validate?: boolean
  /** A flat tree: unique keys, with parents appearing before children. */
  tree?: { key: string; parent: string }
  /** Bounds over numeric expressions evaluated against the complete row. */
  constraints?: NumericConstraint[]
  // On a component: who is told about a write, how long the value lives, and
  // how often a writer's value is taken (lifetime.ts). `save` is the query
  // matched against the stored entity before saving a relayed value.
  sync?: string
  durable?: string
  pace?: string
  save?: string
  expire?: string
  // On a property, true = this text property is full-text indexed (@yaks/fts
  // reads it). On a component, the `comp.prop` names of the text its entities
  // are found by.
  search?: boolean | string[]
  // On a property, true = a component substring index answers `~=` on it.
  // 'property' gives the property its own substring index (@yaks/fts).
  contains?: boolean | string
  // On a property, true = its text is prose a person reads, as Markdown; a
  // list = only on an entity carrying one of these components.
  prose?: boolean | string[]
  kind?: boolean
  before?: string[]
  // On a component reported out of a vocabulary of several namespaces: the
  // label of the one that declared it (@yaks/graph `schemaOf`). A document
  // says it once instead.
  label?: string
  wire?: boolean
  embed?: boolean
  found?: boolean
  notice?: boolean
  substantive?: boolean
  // false = no history; `except` = none on an entity carrying one of these.
  journal?: boolean | { except: string[] }
  // Whether a cleared value keeps a recoverable copy; unsaid, `journal: false`
  // keeps none and every other component does.
  trash?: boolean
  // On a property a boolean (this property alone); on a component the composite
  // property lists. `Vocab.indexes` merges the two forms. Stored references are
  // always indexed: index: true is redundant and false does not opt out.
  unique?: boolean | Composite[]
  index?: boolean | Composite[]
  // native: the properties a row must hold (NOT NULL), on the component
  required?: readonly string[]
  // What the entity's id is derived from. On a property, true; on a component,
  // the property list a composite identity is written across. One tuple, not a
  // list of them: an entity has one id. `Vocab.identity` merges the two forms.
  identity?: boolean | string[]
  aliases?: Record<string, string>
  // an extension vocabulary's keywords are carried here too (keywords.ts)
  [k: string]: unknown
}
