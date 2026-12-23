// The vocabulary described, which is what `graph_schema` answers (./tools.ts):
// one JSON Schema document for a program, and the same facts as markdown for a
// person. The document has the shape of a vocab.json, every component's
// declared entry under one `$defs`, so an answer is read, validated and loaded
// the way any vocabulary document is.
//
// Three sizes, one per question. The index is every component with its
// description and each property's type, small enough to read whole. A
// component asked for by name is its entry as declared, with an example value.
// A kind is the components it is whole, beside the index entries of those a
// whole one also carries. Each answer's `kinds` are the kinds its components
// make, as `narrow` (@yaks/vocab) keeps them, so a program that loads the
// answer back names an entity as this graph does; a component said whole
// that declares its own kind (`kind: true`) still says it there.
//
// Everything is derived: a description is the one the vocabulary carries, and
// a property that has none is described without one.

import {
  declOf,
  isBinary,
  type KindDecl,
  namesKind,
  nearest,
  type PropSchema,
  typesOf,
  type Vocab,
} from '@yaks/vocab'

/** Where a component is documented at length, when the program that opened
 * the graph has such a page — `mail` → the guide's mail page. The vocabulary
 * knows nothing about a guide, so that program supplies this function. */
export type Guide = (comp: string) => string | undefined

/** What is being asked about: nothing for the index, or names of components
 * and kinds. */
export type About = { comps?: string[]; kind?: string; kinds?: string[] }

let kindsOf = ({ kind, kinds = [] }: About) => kind ? [kind] : kinds

let terms = (text: unknown): string[] => {
  if (typeof text != 'string') return []
  return text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
    .match(/[a-z0-9]+/g)?.map((word) =>
      word.replace(/([a-z]{3}[^s])s$/, '$1')
    ) ??
    []
}

// Vocabulary names and descriptions supply the words a caller uses for a
// thing. Match whole words, preferring what a component is over what one of
// its properties happens to mention.
export let related = (
  v: Vocab,
  word: string,
  scope: 'component' | 'kind' | 'all' = 'component',
): string[] => {
  let asked = terms(word)
  if (!asked.length) return []
  let position = (text = '') => {
    let said = terms(text)
    let places = asked.map((term) => said.indexOf(term))
    return places.includes(-1) ? Infinity : Math.max(...places)
  }
  let candidates = [
    ...scope == 'kind' ? [] : v.all.map((name) => ({ name, kind: false })),
    ...scope == 'component'
      ? []
      : v.kinds.map((name) => ({ name, kind: true })),
  ]
  let ranked = candidates.flatMap(({ name, kind }) => {
    let def = kind ? v.kind(name)! : v.def(name)!
    let fields = [name, def.title, def.description]
    let props = v.def(name)?.properties
    if (!kind && props) {
      fields.push(
        ...Object.entries(props).map(([prop, s]) =>
          [prop, s.title, s.description].filter((s) => typeof s == 'string')
            .join(' ')
        ),
      )
    }
    let scores = fields.map((text, i) => {
      let at = position(text)
      return Number.isFinite(at) ? Math.min(i, 3) + at / (at + 1) : Infinity
    })
    let score = Math.min(...scores)
    return Number.isFinite(score) ? [{ name, score }] : []
  }).sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))
  return [...new Set(ranked.map(({ name }) => name))].slice(0, 4)
}

export let schemaHints = (v: Vocab, word: string): string[] =>
  [
    ...new Set([
      ...related(v, word, 'all'),
      ...nearest(word, [...new Set([...v.all, ...v.kinds])]),
    ]),
  ].slice(0, 3)

/** A vocabulary document: the components under one `$defs`, and the kinds
 * they make under `kinds`. */
export type SchemaDoc = {
  $vocabulary?: Record<string, boolean>
  $defs: Record<string, PropSchema>
  kinds?: Record<string, KindDecl>
}

// What deleting the referenced entity does to the entity holding the
// reference, phrased the way its reader asks: what happens to mine when that
// one is deleted.
let DEATH: Record<string, string> = {
  cascade: 'this entity is deleted with it',
  detach: 'this property is cleared',
  release: 'this component is removed and the entity stays',
  keep: 'the reference stays as history',
}

// A value of the right shape for an example: the property's own first example
// where it declares one, otherwise something its type and format would hold,
// and `…` for text that nothing says more about. Never a value anybody should
// keep.
let sample = (s: PropSchema): unknown => {
  if (s.examples?.length) return s.examples[0]
  if (s.enum?.length) return s.enum[0]
  if (s.ref) return '$other'
  if (isBinary(s)) return 'AP+A'
  let t = typesOf(s)[0]
  return t == 'boolean'
    ? true
    : t == 'number' || t == 'integer'
    ? 1
    : t == 'object'
    ? {}
    : t == 'array'
    ? []
    : s.format == 'date-time'
    ? '2026-09-23T12:00:00Z'
    : s.format == 'date'
    ? '2026-09-23'
    : s.format == 'uri'
    ? 'https://example.com'
    : s.format == 'email'
    ? 'ann@example.com'
    : s.format == 'json'
    ? '{}'
    : '…'
}

// A component's example value: every property a client writes, filled in.
let example = (vocab: Vocab, name: string): Record<string, unknown> => {
  let props = vocab.def(name)?.properties ?? {}
  return Object.fromEntries(
    vocab.comp(name)!.writable.map((p) => [p, sample(props[p])]),
  )
}

// A component as the index lists it: what it is and each property's type.
let cut = (vocab: Vocab, name: string): PropSchema => {
  let def = vocab.def(name)!
  return {
    component: true,
    type: 'object',
    ...(def.wire === false ? { wire: false } : {}),
    ...(def.description ? { description: def.description } : {}),
    properties: Object.fromEntries(
      Object.entries(def.properties ?? {}).map((
        [p, s],
      ) => [p, {
        type: s.type,
        ...(s.contentEncoding ? { contentEncoding: s.contentEncoding } : {}),
        ...(s.stamped ? { stamped: true } : {}),
      }]),
    ),
  }
}

// A component whole: its entry as declared, with an example value where it
// declares none of its own, and the label of the namespace that declared it
// where the
// vocabulary says — which a reader loading this one document back needs, to
// know whose views draw it (@yaks/cli `--host`).
let whole = (vocab: Vocab, name: string): PropSchema => {
  let def = vocab.def(name)!
  let info = vocab.comp(name)!
  let from = info.namespace?.label
  let examples = def.examples ??
    (info.wire ? [example(vocab, name)] : undefined)
  return {
    ...def,
    ...(examples ? { examples } : {}),
    ...(from ? { label: from } : {}),
  }
}

// A kind's components: those it is, and those a whole one also carries.
let parts = (vocab: Vocab, name: string) => {
  let k = vocab.kind(name)!
  let is = k.is.filter((n) => vocab.comp(n))
  let carried = Object.keys(k.with).filter((n) =>
    vocab.comp(n) && !is.includes(n)
  )
  return { is, carried }
}

// The components an answer is about, each at the size it is asked for.
let entries = (vocab: Vocab, about: About): [string, PropSchema][] => {
  let kinds = kindsOf(about).map((name) => parts(vocab, name))
  let full = new Set([
    ...kinds.flatMap(({ is }) => is),
    ...about.comps ?? [],
  ])
  let names = new Set(kinds.flatMap(({ is, carried }) => [...is, ...carried]))
  for (let name of about.comps ?? []) names.add(name)
  return (names.size ? [...names] : vocab.all).map((name) => [
    name,
    full.has(name) ? whole(vocab, name) : cut(vocab, name),
  ])
}

/** The vocabulary, or the part of it asked about, as one JSON Schema document:
 * the keyword vocabularies its documents declare, and each component's entry
 * under `$defs`. */
export let schemaOf = (vocab: Vocab, about: About = {}): SchemaDoc => {
  let used = Object.assign(
    {},
    ...vocab.docs.map((d) => d.$vocabulary ?? {}),
  ) as Record<string, boolean>
  let $defs = Object.fromEntries(entries(vocab, about))
  let index = !kindsOf(about).length && !about.comps?.length
  // A component said whole as it was declared may name its kind itself, and
  // a document that declares a kind twice is refused.
  let kinds = vocab.kinds.filter((k) =>
    vocab.kind(k)!.is.every((c) => Object.hasOwn($defs, c)) &&
    !($defs[k] && namesKind($defs[k]))
  ).map((k) => [k, declOf(vocab.kind(k)!, { examples: !index })])
  return {
    ...(Object.keys(used).length ? { $vocabulary: used } : {}),
    $defs,
    ...(kinds.length ? { kinds: Object.fromEntries(kinds) } : {}),
  }
}

let listed = (xs: readonly unknown[]): string => xs.map(String).join(', ')

// The vocabulary's descriptions read as sentences here: a capital first letter
// and a full stop, however each was written.
let sentence = (s: string): string => {
  let t = s.trim()
  return t[0].toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? '' : '.')
}

// One JSON value on one line, spaced the way a person writes it.
let inline = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(inline).join(', ')}]`
    : v && typeof v == 'object'
    ? `{${
      Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`)
        .join(', ')
    }}`
    : JSON.stringify(v)

// A property's type in words: its closed set of values, the component it
// references, its format, or its JSON type.
let typed = (s: PropSchema): string =>
  s.enum?.length
    ? `one of ${listed(s.enum)}`
    : s.ref
    ? `reference to ${s.ref}`
    : isBinary(s)
    ? 'bytes (base64 in JSON)'
    : s.format ?? typesOf(s).join(' or ')

// What is true of a property beyond its type, a word or two each: who writes
// it, whether it is stored, whether its value is unique.
let notes = (vocab: Vocab, comp: string, prop: string, s: PropSchema) => [
  ...(s.stamped ? ['server-owned'] : []),
  ...(s.computed ? ['computed'] : []),
  ...(vocab.indexes(comp).some((i) =>
      i.unique && i.props.length == 1 && i.props[0] == prop
    )
    ? ['unique']
    : []),
  ...(s.store == 'blob' ? ['kept as bytes'] : []),
]

// A property as a list item: its name, type and notes on the first line, and
// beneath it what it means and what deleting what it references does.
let property = (vocab: Vocab, comp: string, prop: string, s: PropSchema) =>
  [
    `- ${[`${prop}: ${typed(s)}`, ...notes(vocab, comp, prop, s)].join(', ')}`,
    ...(s.description ? [sentence(s.description)] : []),
    ...(s.ref && s.death
      ? [`If that ${s.ref} is deleted, ${DEATH[s.death]}.`]
      : []),
    ...(s.ref && s.sustains
      ? [
        `That ${s.ref} is deleted when the last such reference to it goes, and comes back when one is written again.`,
      ]
      : []),
  ].join('\n  ')

// One component as the index shows it, under a heading: what it is, then the
// names of its properties.
let block = (vocab: Vocab, name: string, heading: string): string => {
  let def = vocab.def(name)!
  let props = Object.keys(def.properties ?? {})
  return [
    `${heading} ${name}${vocab.comp(name)?.kind ? ' (kind)' : ''}`,
    def.description && sentence(def.description),
    props.length && listed(props),
  ].filter(Boolean).join('\n\n')
}

// The index body: a heading for each package that declares components, in
// name order, and the components under it. A vocabulary loaded without
// packages has no such level, and its components sit one heading higher.
let grouped = (vocab: Vocab): string => {
  let from = (n: string) => vocab.comp(n)?.namespace?.label
  if (!vocab.all.some(from)) {
    return vocab.all.map((n) => block(vocab, n, '##')).join('\n\n')
  }
  let packages = [...new Set(vocab.all.map(from))]
    .sort((a, b) => a == null ? 1 : b == null ? -1 : a < b ? -1 : 1)
  return packages.map((p) =>
    [
      `## ${p ?? 'no package'}`,
      ...vocab.all.filter((n) => from(n) == p).map((n) =>
        block(vocab, n, '###')
      ),
    ].join('\n\n')
  ).join('\n\n')
}

// A heading of `depth` levels.
let hd = (depth: number, text: string) => `${'#'.repeat(depth)} ${text}`

// One component in full, as a page under a heading of `depth` levels. Asked
// for by name it says its kind and an example of its own; as part of a kind,
// the kind's page says both, whole.
let page = (
  vocab: Vocab,
  name: string,
  guide?: Guide,
  { depth = 1, part = false } = {},
): string => {
  let def = vocab.def(name)!
  let info = vocab.comp(name)!
  let before = info.before.filter((n) => vocab.comp(n))
  let id = vocab.identity(name)
  let props = Object.entries(def.properties ?? {})
  let into = vocab.refProps()
    .filter(([c, p]) => vocab.prop(c, p)?.ref == name)
    .map(([c, p]) => `- ${c}.${p}`)
  let url = guide?.(name)
  let bundle = {
    entity: { eid: '$1' },
    [name]: def.examples?.[0] ?? example(vocab, name),
  }
  return [
    hd(depth, name),
    [
      def.description && sentence(def.description),
      !info.wire && 'Read-only component.',
      !part && info.kind &&
      `A kind: an entity with it is shown as a ${name}` +
        (before.length ? `, even beside ${listed(before)}.` : '.'),
      id.length &&
      `Identified by ${listed(id)}: the same values always name the same ` +
        'entity.',
      info.namespace?.label && `Declared by ${info.namespace.label}.`,
    ].filter(Boolean).join('\n'),
    props.length &&
    hd(depth + 1, 'Properties') + '\n\n' +
      props.map(([p, s]) => property(vocab, name, p, s)).join('\n'),
    into.length && hd(depth + 1, 'Referenced by') + '\n\n' + into.join('\n'),
    !part && (info.wire || def.examples?.length) &&
    hd(depth + 1, info.wire ? 'Example' : 'Read example') + '\n\n    ' +
      inline(bundle),
    url && `Documentation: ${url}`,
  ].filter(Boolean).join('\n\n')
}

// Names as a person lists them: `a`, `a and b`, `a, b and c`.
let and = (xs: string[]): string =>
  xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`

// A kind as declared, as a page: what it is, the components that make one,
// what a whole one also carries and who supplies it, and a whole example.
// The components it is follow, each in full.
let kindPage = (vocab: Vocab, name: string, guide?: Guide): string => {
  let k = vocab.kind(name)!
  let carried = Object.entries(k.with).map(([c, w]) => {
    let how = w === true
      ? 'the writer supplies it'
      : `a rule gives it ${inline(w)} when a ${name} lacks it`
    let what = vocab.def(c)?.description
    return [`- ${c}: ${how}.`, ...(what ? [sentence(what)] : [])]
      .join('\n  ')
  })
  let whole = k.examples[0] ?? Object.fromEntries([
    ...k.is.map((c) => [c, example(vocab, c)]),
    ...Object.entries(k.with).map(([c, w]) => [
      c,
      w === true ? example(vocab, c) : w,
    ]),
  ])
  return [
    `# ${name} (kind)`,
    [
      k.description && sentence(k.description),
      `An entity carrying ${and(k.is)} is a ${name}.`,
      k.prefix != null && `Its short ids read ${k.prefix}-1, ${k.prefix}-2, ….`,
      k.namespace?.label && `Declared by ${k.namespace.label}.`,
    ].filter(Boolean).join('\n'),
    carried.length && '## With\n\n' + carried.join('\n'),
    '## Example\n\n    ' + inline({ entity: { eid: '$1' }, ...whole }),
    ...k.is.filter((c) => vocab.comp(c)).map((c) =>
      page(vocab, c, guide, { depth: 2, part: true })
    ),
  ].filter(Boolean).join('\n\n')
}

/** The same answer as {@link schemaOf}, as markdown for a person to read
 * unrendered: headings for structure and nothing bold. The index is a heading
 * for each package and one for each component it declares; a component asked
 * for is a page of its own, its properties nested beneath it; and a kind is
 * its declaration as a page, the components it is nested beneath it. */
export let proseOf = (
  vocab: Vocab,
  about: About = {},
  guide?: Guide,
): string => {
  let pages = [
    ...kindsOf(about).map((n) => kindPage(vocab, n, guide)),
    ...(about.comps ?? []).map((n) => page(vocab, n, guide)),
  ]
  if (pages.length) return pages.join('\n\n')
  return [
    '# Components',
    [
      vocab.kinds.length &&
      `An entity is shown as the first kind it carries: ${
        listed(vocab.kinds)
      }.`,
      'Name a component for its properties in full, or a kind for what ' +
      'makes one and what a whole one carries.',
    ].filter(Boolean).join('\n'),
    grouped(vocab),
  ].join('\n\n')
}
