// @yaks/vocab — the vocabulary format: a way to describe a set of components
// as a JSON Schema (2020-12) document plus a small set of custom keywords, and
// the runtime that loads such a document and answers questions about it.
//
// The components you declare are an instance of the format; a small app is a
// smaller instance in the same format — an app just composes fewer documents.
// The only components it declares are the format's own: the meta vocabulary a
// vocabulary is described in as entities, which a host composes through
// `@yaks/vocab/vocab` like any plugin's words.
//
// The pieces:
//   meta.ts      the core keyword set (a JSON Schema $vocabulary document),
//                the meta-schema a vocabulary document validates against, and
//                the meta vocabulary (`_namespace`, `_comp`, `_prop`, `_effect`,
//                `_before`)
//   keywords.ts  the extension point: another package registers its own
//                keywords, and the loader carries them without interpreting
//                them
//   namespace.ts a word's identity, from its `$id`, and the namespace (an
//                identity and a label) a document declares its words in
//   reading.ts   reading in a namespace: the word a bare label, a full label
//                or an identity means to one reader (`Vocab.in`)
//   names.ts     the refusals for a name: `Unknown`, and `Ambiguous` for a
//                bare label that means several words
//   vocab.ts     loadVocab(docs) → Vocab: the query and routing API a storage
//                binder (@yaks/sql) calls — property types, path routing,
//                kindOrder/kindOf, delete worklists, instance checks
//   validate.ts  document validation: the storable profile, reserved names,
//                additive-forever evolution
//   order.ts     the derived ordering (alphabetical + topological over `before`)
//   pick.ts      some of a document's components, as a document of their own
//   lifetime.ts  what a component declares about its own state:
//                `sync` (who is told about a write) and `durable` (how long a
//                value lives), `pace` (how often a write is taken) and `save`
//                (the query allowing a peer-relayed value to be stored)
//   rules.ts     rulesIn(docs) → the rules a vocabulary declares: a `$defs`
//                entry marked `rule: true` is a query the graph runs, and
//                there is no implementation to join it to; a kind's `with`
//                values are the rules that complete it
//   effects.ts   effectsIn(docs) → the effects a vocabulary declares: a
//                `$defs` entry marked `effect: true` names what a commit owes,
//                and a plugin's code runs it by that name
//   status.ts    the `status` keyword: a component's computed status, read
//                off the components its entity wears
//   bundles.ts   toBundles(doc) / fromBundles(bundles): a vocabulary as
//                entities in the meta vocabulary, and back

export * from './types.ts'
export * from './infer.ts'
export { identity, identityIn, idOf, nameIn, namespaceOf } from './namespace.ts'
export * from './order.ts'
export * from './kinds.ts'
export * from './pick.ts'
export * from './lifetime.ts'
export * from './vocab.ts'
export type { Reader } from './reading.ts'
export * from './validate.ts'
export * from './meta.ts'
export * from './keywords.ts'
export * from './rules.ts'
export * from './effects.ts'
export * from './bundles.ts'
export * from './changed.ts'
export * from './extend.ts'
export { vocabFormat } from './format.ts'
