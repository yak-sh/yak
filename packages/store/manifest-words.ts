// What an app's vocab.json says, compared and described as a document: the
// words it declares, those it borrows of another app, and what it leaves unsaid.
import type { Derived } from '@yaks/sql'
import { refuse } from '@yaks/tools/arguments'
import { type Host, url } from '@yaks/platform/host'
import {
  kept as durableValue,
  type Keywords,
  ms,
  type PropSchema,
  said as syncValue,
  same,
  typesOf,
  type Vocab,
  type VocabDoc,
} from '@yaks/vocab'
import { blobKeywords } from '@yaks/blob'
import { edgeKeywords } from '@yaks/edge'
import { keyKeywords } from '@yaks/key'
import { memberKeywords } from '@yaks/member'
import { prefixes } from '@yaks/id'
import { fenceKeywords } from './fencing.ts'
import type { Series } from '@yaks/graph/storage'
import { computed as built, derived as builds } from '@yaks/builders/vocab'
import { sessionDerived } from '@yaks/session/status'
import { computed as written, writers } from '@yaks/provenance/writers'
import { turnKeywords } from '@yaks/provenance/turn'
import type { Computed } from '@yaks/match'
import { EXAMPLE } from './manifest.ts'

/** A document that declares its words, though it may declare none. */
export type Defined = VocabDoc & { $defs: Record<string, PropSchema> }

/** The keyword vocabularies the stores have always understood. */
export let appKeywords: Keywords[] = [
  blobKeywords,
  edgeKeywords,
  keyKeywords,
  memberKeywords,
  turnKeywords,
]
export let metaKeywords: Keywords[] = [
  fenceKeywords,
  ...appKeywords,
]
/** The packages an app's declaration names as its `"platform"` dependencies
 * (`stated`, from its package.json). */
export let packagesOf = (doc: VocabDoc): string[] =>
  Array.isArray(doc.packages) ? doc.packages : []

// The names an app's own manifest declares, which no dependency lends again.
/** The names a manifest declares itself, less those it only extends. */
export let declares = (doc: VocabDoc): string[] =>
  Object.entries(doc.$defs ?? {}).filter(([, s]) => s?.extends !== true)
    .map(([name]) => name)
export let appDerived = (vocab: Vocab, reading: Derived = {}): Derived => ({
  ...sessionDerived(vocab, reading),
  ...builds(vocab),
  ...vocab.prop('authorship', 'writers') ? writers : {},
})
/** {@link appDerived}'s reads for an app's rows kept in memory (@yaks/ram). */
export let appComputed = (vocab: Vocab): Computed => ({
  ...built(vocab),
  ...vocab.prop('authorship', 'writers') ? written : {},
})

// The names a manifest's $defs take, save its commands and its lens steps.
export let words = (doc: VocabDoc): [string, PropSchema][] =>
  Object.entries(doc.$defs ?? {}).filter(([, e]) =>
    e?.tool !== true && e?.lens !== true
  )
// Its components: those names, save its rules and its effects.
export let components = (doc: VocabDoc): [string, PropSchema][] =>
  words(doc).filter(([, e]) => e?.rule !== true && e?.effect !== true)

export let componentsOf = (docs: VocabDoc[]): string[] =>
  docs.filter((d) => d.reserved !== false).flatMap((d) =>
    components(d).map(([name]) => name)
  )
// The most of an app's own components a refusal lists.
let OWN = 12
/** Where a word of the caller's own comes from, ending a refusal of one the
 * app's store does not speak. `own` is what the app's vocab.json declares,
 * said when there are few enough to read at a glance. An app never deployed
 * (`released` false) holds none of its words yet, whatever its draft
 * declares: app_deploy installs them. */
export let teach = (
  env: Host = {},
  own?: string[],
  released = true,
): string =>
  (released
    ? " — the app's vocab.json does not declare it" +
      (own && own.length <= OWN
        ? own.length
          ? ` (it declares ${own.map((c) => `.${c}`).join(', ')})`
          : ' (it declares no components yet)'
        : '') +
      '. To add it, edit vocab.json with app_files and release it with ' +
      'app_deploy. Call graph_schema() to list the components and their properties. ' +
      `Example vocab.json: ${EXAMPLE}`
    : ' — the app has not been deployed yet, so none of the words its ' +
      'vocab.json declares are installed: app_deploy installs them. A word ' +
      `the draft's vocab.json does not declare yet is declared there first, ` +
      `like ${EXAMPLE}`) +
  ` · how to declare one: call guide with page components, or ${
    url(env, '/docs.md')
  }`

// The words that name a property's type, and the JSON Schema each is. A
// manifest writes the schema; these are for reading one back in a sentence — a
// refusal saying what a property already is, the types a CSV's cells are
// coerced to (@yaks/store/csv).
export type Word =
  | 'text'
  | 'number'
  | 'bool'
  | 'time'
  | 'url'
  | 'object'
  | 'array'
export let WORDS: Record<Word, PropSchema> = {
  text: { type: 'string' },
  number: { type: 'number' },
  bool: { type: 'boolean' },
  time: { type: 'string', format: 'date-time' },
  url: { type: 'string', format: 'uri' },
  object: { type: 'object' },
  array: { type: 'array' },
}

/** The word that names a declared property's type: the one its type and
 * format name, else the one its type alone names — a `priority` is a number,
 * and so is an `integer` — else `text`, which is what anything else stores as.
 * A union is its members' words, `number or text`, in one order however the
 * manifest listed them, and may hold `null` besides. */
export let wordOf = (s: PropSchema): string => {
  let types = typesOf(s)
  if (types.length > 1) {
    return [...new Set(types.map((type) => wordOf({ ...s, type })))].sort()
      .join(' or ')
  }
  let type = s.type == 'integer' ? 'number' : s.type
  let words = Object.entries(WORDS)
  let named =
    words.find(([, one]) => one.type == type && one.format == s.format) ??
      words.find(([, one]) => one.type == type && !one.format)
  return named?.[0] ?? (type == 'null' ? 'null' : 'text')
}

// Whether two declarations of one property store the same thing: the same JSON
// types, in any order, and the same format. A union is an array, so it is
// compared by what it holds.
/**
 * A document as `{comp: {prop: word}}` — every component's properties as the
 * word that names each one's type. That is how the kernel reads a
 * vocabulary where it needs the types and not the keywords (tools.ts `sheetOf`,
 * @yaks/reach `spoken`); the document itself is what a store keeps and answers.
 */
export let wordsOf = (doc: VocabDoc): Record<string, Record<string, string>> =>
  Object.fromEntries(
    Object.entries(doc.$defs ?? {}).map(([name, schema]) => [
      name,
      Object.fromEntries(
        Object.entries(schema.properties ?? {}).map((
          [prop, s],
        ) => [prop, wordOf(s)]),
      ),
    ]),
  )

/**
 * `main` with every word `others` add to it: each component it lacks, and
 * each property a component it has lacks, as the other declares it. A word
 * main speaks keeps its own declaration, whether `main` declares it or a
 * package it loads does (`spoken`, its composed `Vocab.def`): a branch that
 * still declares a component a package now gives main adds only the
 * properties the package's lacks. What a store's schema holds beside its own
 * words, for the words its branches speak (graph.ts `#fitted`).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let main = { $defs: { card: { properties: { name: { type: 'string' } } } } }
 * let draft = { $defs: {
 *   card: { properties: { name: { type: 'number' }, color: { type: 'string' } } },
 *   note: { properties: { text: { type: 'string' } } },
 *   job: { properties: { source: { type: 'string' } } },
 * } }
 * let spoken = (name: string) =>
 *   name == 'job' ? { properties: { state: { type: 'object' } } } : undefined
 * assertEquals(widened(main, [draft], spoken).$defs, {
 *   card: { properties: { name: { type: 'string' }, color: { type: 'string' } } },
 *   note: { properties: { text: { type: 'string' } } },
 *   job: { properties: { source: { type: 'string' }, state: { type: 'object' } } },
 * })
 * ```
 */
export let widened = (
  main: VocabDoc,
  others: VocabDoc[],
  spoken: (name: string) => PropSchema | undefined = () => undefined,
): VocabDoc => {
  let defs = { ...main.$defs }
  for (let other of others) {
    for (let [name, def] of Object.entries(other.$defs ?? {})) {
      let had = defs[name] ?? spoken(name)
      let adds = Object.keys(def.properties ?? {}).some((p) =>
        !had?.properties?.[p]
      )
      if (had && !adds) continue
      defs[name] = had
        ? {
          ...had,
          properties: { ...def.properties, ...had.properties },
        }
        : def
    }
  }
  return { ...main, $defs: defs }
}

// A store's declaration with each word it holds as the app's own, which the
// manifest now leaves to a dependency lending the same word (a package took
// it over, as @yaks/print did PrintBound's print_* words), grown by what the
// package declares of it: the store's table stays where its rows are, and
// what the package adds reaches it, so the package's code can write it. A
// property the package types otherwise is held to its rows as a retype is,
// and one it lacks leaves once no row holds a value there.
export let grownBy = (
  was: VocabDoc,
  theirs: Record<string, PropSchema>,
  lends: Record<string, PropSchema>,
  rows: (name: string, prop?: string) => number,
  retype: (name: string, prop: string, had: PropSchema) => void,
): {
  was: Defined
  added: string[]
  retyped: string[]
  dropped: string[]
} => {
  let defs = { ...was.$defs }
  let added: string[] = [], retyped: string[] = [], dropped: string[] = []
  for (let [name, held] of Object.entries(defs)) {
    let given = lends[name]
    if (!given || held.extends === true || name in theirs) continue
    let props = { ...held.properties }
    for (let prop of Object.keys(props)) {
      if (given.properties?.[prop] || rows(name, prop)) continue
      delete props[prop]
      dropped.push(`${name}.${prop}`)
    }
    for (let [prop, said] of Object.entries(given.properties ?? {})) {
      let had = props[prop]
      if (had && same(had, said)) continue
      if (had) {
        retype(name, prop, had)
        retyped.push(`${name}.${prop}`)
      }
      props[prop] = said
      added.push(`${name}.${prop}`)
    }
    defs[name] = { ...held, properties: props }
  }
  return { was: { ...was, $defs: defs }, added, retyped, dropped }
}

/**
 * Where each word of a space lives: the component schemas one app homes, by
 * name. Read off that app's `/vocab`, which answers only the words it homes —
 * so a use never looks like a second declaration (tools.ts `homesIn`).
 */
export type Homes = Record<
  string,
  { at: string; props: Record<string, PropSchema>; schema?: PropSchema }
>

// How a manifest's word differs from its home's, which no borrower may: its
// lifetime (a name does not override it, or a relayed cursor silently becomes
// stored data) or a property's type.
let clashes = (
  name: string,
  schema: PropSchema,
  home: Homes[string],
): string | undefined => {
  let declaredSync = syncValue(schema.sync)
  let homeSync = syncValue(home.schema?.sync)
  let declaredDurable = durableValue(schema.durable)
  let homeDurable = durableValue(home.schema?.durable)
  let sameDurable = declaredDurable == homeDurable ||
    (ms(declaredDurable) != null && ms(declaredDurable) == ms(homeDurable))
  if (declaredSync != homeSync || !sameDurable) {
    return `${name} declares sync: ${declaredSync}, durable: ${declaredDurable} ` +
      `here, but sync: ${homeSync}, durable: ${homeDurable} in ${home.at}, where ${name} lives — ` +
      'a borrowed component keeps its home’s lifetime; use a distinct name for a different aspect'
  }
  for (let [prop, s] of Object.entries(schema.properties ?? {})) {
    let had = home.props[prop]
    if (had && !same(had, s)) {
      return `${name}.${prop} is ${wordOf(s)} here and ${
        wordOf(had)
      } in ${home.at}, ` +
        `where ${name} lives — a property keeps the type its rows were written ` +
        `under, so declare ${prop} as ${
          wordOf(had)
        } as ${home.at} does, or give ` +
        'this one a property name of its own'
    }
  }
}

/**
 * A manifest split by home. A word another app in the space already declares
 * is not a second declaration but a use (T-32728): nothing is planted here,
 * the writes route to the home store (reach.ts), and a property this manifest
 * adds grows the HOME's table by the additive rule {@link grew} holds every
 * store to.
 *
 * So a manifest arrives split three ways: `mine` the words this app homes,
 * `uses` the words it borrows and where each lives, and `grows` the properties
 * each home has to add. A property travels as its schema, never as its type
 * alone: `search` and every other keyword belong to the property, and the store
 * that plants it is the one that reads them (T-37546).
 *
 * A word whose contract differs from its home's is refused before any growth:
 * another lifetime, or the same property with another type, since the rows
 * already written under the home's type are the record of what that property
 * is, and no manifest may rewrite them. With `apart`, such a word stays this
 * app's own instead: a copy of a published app, whose installer can edit
 * neither manifest, keeps its own table of it beside the home's.
 *
 * A manifest that says `local` keeps every word its own store's, homes or
 * none: nothing is borrowed, so nothing is grown or refused elsewhere.
 */
export let homed = (
  next: VocabDoc,
  homes: Homes,
  apart = false,
): {
  mine: Defined
  uses: Record<string, string>
  grows: Record<string, Record<string, Record<string, PropSchema>>>
} => {
  if (next.local) homes = {}
  let mine: Record<string, PropSchema> = {}
  let uses: Record<string, string> = {}
  let grows: Record<string, Record<string, Record<string, PropSchema>>> = {}
  for (let [name, schema] of Object.entries(next.$defs ?? {})) {
    let home = homes[name]
    // A rule holds no rows to share: each store runs the ones its app declares.
    if (!home || schema.rule === true || home.schema?.rule === true) {
      mine[name] = schema
      continue
    }
    let clash = clashes(name, schema, home)
    if (clash) {
      if (!apart) throw refuse('arguments', `vocab.json: ${clash}`)
      mine[name] = schema
      continue
    }
    uses[name] = home.at
    let add: Record<string, PropSchema> = {}
    for (let [prop, s] of Object.entries(schema.properties ?? {})) {
      if (!home.props[prop]) add[prop] = s
    }
    if (Object.keys(add).length) {
      grows[home.at] = { ...grows[home.at], [name]: add }
    }
  }
  return { mine: { ...next, $defs: mine }, uses, grows }
}

/**
 * A home's next words, `mine` as its manifest declares them, with each word a
 * peer still borrows of it kept: a release may stop naming a component or a
 * property its borrowers still declare, and their rows are written under it.
 * A manifest that withdraws nothing it declared before (`current`), or keeps
 * to its own store, lends as it says; only then are the peers' serving
 * manifests read (`peers`).
 */
export let lending = async <D extends VocabDoc>(
  slug: string,
  current: Record<string, PropSchema>,
  mine: D,
  peers: () => Promise<VocabDoc[]>,
): Promise<D> => {
  let withdrawn = Object.entries(current).some(([name, schema]) =>
    !(name in (mine.$defs ?? {})) ||
    Object.entries(schema.properties ?? {}).some(([prop, was]) =>
      JSON.stringify(was) !=
        JSON.stringify(mine.$defs?.[name]?.properties?.[prop])
    )
  )
  if (!withdrawn || mine.local) return mine
  let defs: Record<string, PropSchema> = { ...mine.$defs }
  let names = new Set([...Object.keys(current), ...Object.keys(defs)])
  for (let peer of await peers()) {
    let words: Homes = Object.fromEntries(
      [...names].map((name) => [name, {
        at: slug,
        props: defs[name]?.properties ?? {},
        schema: defs[name] ?? current[name],
      }]),
    )
    // A peer whose word differs keeps its own and borrows nothing.
    let borrowed = homed(peer, words, true)
    for (let name of Object.keys(borrowed.uses)) {
      let props = borrowed.grows[slug]?.[name]
      if (defs[name] && !props) continue
      defs[name] = {
        ...(defs[name] ?? current[name] ?? peer.$defs?.[name]),
        component: true,
        properties: { ...defs[name]?.properties, ...props },
      }
    }
  }
  return { ...mine, $defs: defs }
}

/**
 * What a deploy says about a word it uses from another app: where the
 * component lives, whether the caller is an agent, command or page.
 */
export let livesIn = (uses: Record<string, string>): string[] =>
  Object.entries(uses).map(([name, at]) => `uses: ${name} from ${at}`)

/**
 * The components a manifest declares with no `description`. An agent that
 * meets one knows only its name, since the descriptions are the app's
 * documentation (D-162751). Nothing is refused for it.
 */
export let undescribed = (doc: VocabDoc): string[] =>
  components(doc)
    .filter(([, s]) => !s.description?.trim())
    .map(([name]) => name)

// A property whose name cannot say what it takes: a reference, which names
// no kind of thing it points at, and a flag, which names no meaning for true.
let mute = (s: PropSchema) =>
  !s.description?.trim() && !s.stamped && s.computed !== true &&
  (!!s.ref || s.type == 'boolean')

/**
 * What an app's vocabulary leaves an agent to guess, as warnings it is shown
 * until each is written (D-162751, C-162917): the components with no
 * `description`, then the references and flags with none. They stand on the
 * app, said by the deploy, `commands` naming it and `app_errors`, and they go
 * when the descriptions are written and deployed. Nothing is refused.
 */
export let unwritten = (doc: VocabDoc, file = 'vocab.json'): string[] => {
  let quiet = undescribed(doc)
  let props = components(doc).flatMap(([name, s]) =>
    Object.entries(s.properties ?? {})
      .filter(([, p]) => mute(p))
      .map(([prop]) => `${name}.${prop}`)
  )
  return [
    ...quiet.length
      ? [
        `no description yet: ${quiet.join(', ')} — say in ${file} what ` +
        'each is and where a person sees it',
      ]
      : [],
    ...props.length
      ? [
        `no description yet: ${props.join(', ')} — say what each reference ` +
        'points at and what each flag means',
      ]
      : [],
  ]
}

/** A home's manifest as a borrower's release leaves it: each property no app
 * names of its words any more gone, each new one `added`, the rest as the
 * home declared it. */
export let regrown = (
  was: VocabDoc,
  grows: Record<string, Record<string, PropSchema>> = {},
  retired: Record<string, string[]> = {},
): { doc: VocabDoc; added: string[] } => {
  let defs: Record<string, PropSchema> = { ...was.$defs }
  for (let [name, props] of Object.entries(retired)) {
    let remaining = { ...defs[name]?.properties }
    for (let prop of props) delete remaining[prop]
    defs[name] = { ...defs[name], properties: remaining }
  }
  let added: string[] = []
  for (let [name, props] of Object.entries(grows)) {
    defs[name] = {
      ...defs[name],
      properties: { ...defs[name]?.properties, ...props },
    }
    for (let prop of Object.keys(props)) added.push(`${name}.${prop}`)
  }
  return { doc: { ...was, $defs: defs }, added }
}

/**
 * The words an app holds already, for {@link unsaid}: those its serving
 * declaration says, and those its store declares. They differ where a store
 * outlived its declaration, as one restored beside a new app row does, and
 * the store's words are the app's because its rows were written under them.
 *
 * ```ts
 * import { heldWords } from './manifest-words.ts'
 * import { equal } from '@std/assert'
 *
 * equal(
 *   Object.keys(heldWords({ $defs: { day: {} } }, { $defs: { cost: {} } }).$defs!),
 *   ['cost', 'day'],
 * )
 * ```
 */
export let heldWords = (
  said: VocabDoc = {},
  stored: VocabDoc = {},
): VocabDoc => ({
  $defs: { ...stored.$defs, ...said.$defs },
})

/**
 * How this store numbers its entities, read off the vocabulary it woke with:
 * @yaks/id's document is the one place `entity.num` is declared, so a store
 * that loaded it numbers each entity holding a component that declares a
 * `prefix`, in that letter's series, and one that did not numbers nothing.
 * The storage adapter is told this (graph.ts), so there is one answer rather
 * than a vocabulary saying one thing and the writer doing another.
 */
export let numbered = (v: Vocab): false | Series =>
  !!v.prop('entity', 'num') && prefixes(v)

// The views a tools manifest names. It reads the JSON as written and says
// nothing about whether it is a manifest at all: what is in the slot is
// whatever the kernel put there.
let entries = (manifest: string): [string, Record<string, unknown>][] => {
  try {
    let held = JSON.parse(manifest)
    return held && typeof held == 'object' && !Array.isArray(held)
      ? Object.entries(held as Record<string, Record<string, unknown>>)
      : []
  } catch {
    return []
  }
}

/** The set of pages a manifest's commands draw their answers in, which is what
 * `resources/list` is made of: a release that changes it is news to every
 * agent connected who can reach the app. */
export let viewed = (manifest: string): string =>
  [...new Set(entries(manifest).map(([, t]) => t?.view).filter(Boolean))]
    .map(String).sort().join('\n')
