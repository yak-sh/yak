// An app's vocab.json read as one document: the rules every host that serves
// an app loads its manifest by, so a manifest means the same in each. Which
// names the platform already says, and what a deploy keeps of the manifest
// before it, are the deploying host's to say.
import { CallError } from '@yaks/tools/errors'
import { conditioned, floored, isFloor, permitted, unowned } from '@yaks/member'
import { acceptsErrors } from '@yaks/blob'
import { unturned } from '@yaks/provenance/turn'
import { read, stringify as yaml } from '@yaks/yaml'
import { parse } from '@yaks/query'
import {
  type KindDecl,
  metaDoc,
  type PropSchema,
  storable,
  type Vocab,
  type VocabDoc,
  vocabFormat,
} from '@yaks/vocab'
import { docs as lensDocs } from '@yaks/lens/vocab'
import { url } from './host.ts'
import { VOCABS } from './names.ts'
import { sessionLens } from './lenses.ts'
import { noticeEffects } from './notices-vocab.ts'

let refuse = (code: string, text: string) => new CallError(code, text)

/** The smallest manifest, as a refusal shows one. */
export let EXAMPLE: string =
  '{"$defs": {"recipe": {"properties": {"serves": {"type": "number"}}}}}'
/** A `kinds` entry, as a refusal shows one. */
export let KINDS: string =
  '{"kinds": {"meal": {"is": ["dish"], "with": {"doc": true, "tasting": {"stars": 0}}}}}'
/** The guide's page, where a refusal sends the person writing a manifest. */
export let GUIDE: string = url({}, '/docs.md')

let object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v == 'object' && !Array.isArray(v)

type Definitions = NonNullable<VocabDoc['$defs']>
type Borrower = { slug: string; vocab: VocabDoc; uses: Record<string, string> }

/** The words a leaving home hands its borrowers ({@link rehome}): its own
 * declarations, and for a use it declares nothing of, the declaration the
 * borrower's own release made of it, read through `released` only where one
 * is needed. A word recovered from one borrower is there for the next. */
export let handed = async <U extends { uses: Record<string, string> }>(
  leaving: string,
  words: Definitions,
  users: U[],
  released: (user: U) => Promise<VocabDoc | null>,
): Promise<Definitions> => {
  let out = { ...words }
  for (let user of users) {
    let missing = Object.keys(user.uses).filter((name) =>
      user.uses[name] == leaving &&
      !(Object.hasOwn(out, name) && object(out[name]))
    )
    if (!missing.length) continue
    let original = await released(user)
    for (let name of missing) {
      let schema = original?.$defs?.[name]
      if (schema) out[name] = schema
    }
  }
  return out
}

/** Give each recoverable word to its first borrower in directory order.
 * A use whose declaration is gone can be dropped with its retiring home. */
/// rehome('home', {}, [{ slug: 'borrower', vocab: {}, uses: { marker: 'home', note: 'other' } }])[0]!.uses -> { note: 'other' }
export let rehome = <B extends Borrower>(
  leaving: string,
  words: Definitions,
  borrowers: B[],
): B[] => {
  let homes = new Map<string, string>()
  return borrowers.map((borrower) => {
    let { slug, vocab } = borrower
    let defs = { ...vocab.$defs }
    let uses = { ...borrower.uses }
    for (let [name, from] of Object.entries(uses)) {
      if (from != leaving) continue
      delete uses[name]
      let schema = Object.hasOwn(words, name) ? words[name] : undefined
      if (!object(schema)) continue
      let at = homes.get(name) ?? slug
      homes.set(name, at)
      if (at == slug) defs[name] = schema
      else uses[name] = at
    }
    return { ...borrower, vocab: { ...vocab, $defs: defs }, uses }
  })
}

/** One component an app declared. Its own word is the most specific thing said
 * about a row — an entity wearing `recipe` is a recipe, not the `doc` it also
 * wears for its title — so it is a kind sorting before `doc` unless the
 * manifest says otherwise, which is also what earns it its two tools
 * (./app-commands.ts). A manifest that declares `kinds` says which its kinds are, so
 * there a component is one only where it says `kind: true` itself. */
let mine = (schema: PropSchema, implicit: boolean): PropSchema => {
  if (schema.lens === true || schema.effect === true) return schema
  // A rule is a query the store runs, no component. One kept from before this
  // was so carries a component's markers, which are taken off as it is read.
  if (schema.rule === true) {
    let { component, kind: _, type: _type, before, ...rule } = schema
    let stamped = component === true && String(before) == 'doc'
    return before === undefined || stamped ? rule : { ...rule, before }
  }
  return {
    // `component: true` is the marker @yaks/vocab wants on a component, and it
    // is put on here rather than asked of the person: an app manifest's $defs
    // entries are its components, save the ones marked as something else, and
    // a store that accepted one before the marker existed reads back the same
    // way (T-37551).
    component: true,
    type: 'object',
    ...implicit || schema.kind === true ? { kind: true, before: ['doc'] } : {},
    ...schema,
    ...schema.description === undefined && typeof schema.title == 'string' &&
        schema.title.trim()
      ? { description: schema.title }
      : {},
  }
}

/** One kind an app declared under `kinds`: like a component of its own, it
 * sorts before the `doc` its rows wear for their titles, unless it says what it
 * sorts before. */
let kindOf = (decl: KindDecl): KindDecl =>
  object(decl) && decl.before === undefined
    ? { ...decl, before: ['doc'] }
    : decl

/**
 * The manifest words that open a spend to the app's visitors, each with what
 * it lets them do: `"open"` lets anyone who may write the app do it, where only
 * its members may otherwise. `models` is asking the app's models (graph.ts
 * `FLOORS`, D-40545); `rtc` is its voice door (rtc.ts, D-40615).
 */
export let OPENS: Record<string, string> = {
  models: 'ask its models',
  rtc: 'speak and listen through its voice door',
}

/** Who may join an app through its own rows (workers/yak join.ts): a
 * manifest's `join` word, or the one its space's owner set on the app. */
export type Join = {
  emails?: string[]
  phones?: string[]
  where?: string
  domain?: string
  role?: 'viewer' | 'editor'
}

/** The shape shared by the directory and the app_set tool. */
export let joinSchema: PropSchema = {
  type: 'object',
  properties: {
    emails: { type: 'array', items: { type: 'string' } },
    phones: { type: 'array', items: { type: 'string' } },
    where: { type: 'string' },
    domain: { type: 'string' },
    role: { type: 'string', enum: ['viewer', 'editor'] },
  },
}

/** Remove the source app's join policy from a manifest that will be installed. */
export let withoutJoin = (source: string, file: string): string => {
  if (!source.trim()) return source
  let { join, ...words } = (read(source, file) ?? {}) as VocabDoc
  if (join === undefined) return source
  let kept = vocabFormat.write(words)
  return file.endsWith('.json') ? JSON.stringify(kept, null, 2) : yaml(kept)
}

/**
 * What is wrong with a manifest's `join` (join.ts): `emails` and `phones`
 * name this manifest's own properties as `component.property` (`phones` may
 * also name the platform's `phone.number`), `where` is a query, `domain` is
 * an email domain, `role` is viewer or editor, and at least one of emails,
 * phones or domain is said.
 */
/// joinErrors({ domain: 'example.org' }, {}) -> []
/// joinErrors({ emails: ['m.email'] }, { m: { properties: { email: {} } } }) -> []
/// joinErrors({ phones: ['phone.number'], where: '.m.status=member' }, {}) -> []
/// joinErrors({ phones: ['phone.number'], where: '(.m.status=x' }, {}).length -> 1
/// joinErrors({ role: 'owner' }, {}).length -> 2
export let joinErrors = (join: unknown, defs: unknown): string[] => {
  if (!object(join)) {
    return [
      'it is an object: { "emails": ["member.email"], "phones": ' +
      '["phone.number"], "domain": "example.org", "role": "viewer" }',
    ]
  }
  let own = object(defs) ? defs : {}
  let declared = (path: string) => {
    let [comp, prop, ...more] = path.split('.')
    let def = own[comp]
    return !more.length && object(def) && object(def.properties) &&
      prop in def.properties
  }
  let paths = (name: string, list: unknown, also: string[] = []) =>
    list === undefined ||
      Array.isArray(list) && list.every((e) => typeof e == 'string')
      ? (list as string[] ?? []).filter((e) =>
        !declared(e) && !also.includes(e)
      ).map((e) =>
        `${name}: ${e} is not a component.property this manifest declares`
      )
      : [
        `${name} is a list of component.property names, e.g. ["member.${
          name.slice(0, -1)
        }"]`,
      ]
  let { emails, phones, where, domain, role, ...rest } = join
  let query = () => {
    try {
      parse(where as string)
      return []
    } catch (e) {
      return [`where is a query: ${(e as Error).message}`]
    }
  }
  return [
    ...Object.keys(rest).map((k) =>
      `${k} is not one of its words: emails, phones, where, domain, role`
    ),
    ...paths('emails', emails),
    ...paths('phones', phones, ['phone.number']),
    ...where === undefined
      ? []
      : typeof where == 'string' && where.trim()
      ? query()
      : ['where is a query, such as ".member.status=current"'],
    ...domain === undefined ||
        typeof domain == 'string' && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(domain)
      ? []
      : ['domain is an email domain, such as example.org, without the @'],
    ...role === undefined || role == 'viewer' || role == 'editor'
      ? []
      : ['role is viewer or editor: what joining makes them'],
    ...emails === undefined && phones === undefined && domain === undefined
      ? ['it names emails, phones, a domain, or some of them: who may join']
      : [],
  ]
}

/**
 * What is wrong with a manifest's `kinds` (@yaks/vocab kinds.ts): an object of
 * kinds by name, each an object whose `is` lists component names, whose `with`
 * maps each component to `true` (its writer supplies it) or to the values a
 * rule gives it, and whose `before` lists kinds. Which components exist is
 * {@link unsaid}'s to say, at the doors a new manifest comes through.
 */
/// kindErrors({ meal: { with: { doc: true, tasting: { stars: 0 } } } }) -> []
/// kindErrors({ meal: { is: ['recipe', 'guest'] } }) -> []
/// kindErrors({ recipe: { with: { doc: false } } }).length -> 1
/// kindErrors({ recipe: { is: 'recipe' } }).length -> 1
/// kindErrors(['recipe']).length -> 1
export let kindErrors = (kinds: unknown): string[] => {
  if (!object(kinds)) {
    return [`it is an object, one entry per kind: ${KINDS}`]
  }
  let names = (v: unknown) =>
    Array.isArray(v) && v.length > 0 && v.every((e) => typeof e == 'string')
  let WORDS = ['title', 'description', 'is', 'with', 'before', 'examples']
  return Object.entries(kinds).flatMap(([name, d]) => {
    if (!object(d)) return [`${name} is an object: ${KINDS}`]
    return [
      ...Object.keys(d).filter((k) => !WORDS.includes(k)).map((k) =>
        `${name}.${k} is not one of its words: ${WORDS.join(', ')}`
      ),
      ...d.is === undefined || names(d.is)
        ? []
        : [`${name}.is lists the components that make one, e.g. ["${name}"]`],
      ...d.before === undefined || names(d.before)
        ? []
        : [`${name}.before lists the kinds it sorts before`],
      ...d.with === undefined
        ? []
        : !object(d.with)
        ? [`${name}.with is an object of components: {"doc": true}`]
        : Object.entries(d.with).filter(([, w]) => w !== true && !object(w))
          .map(([c]) =>
            `${name}.with.${c} is true (its writer supplies it) or the ` +
            `values a rule gives it, e.g. {"stars": 0}`
          ),
      ...d.examples === undefined ||
          Array.isArray(d.examples) && d.examples.every(object)
        ? []
        : [`${name}.examples is a list of whole bundles of one`],
    ]
  })
}

/** The files an app's words may be written in (./names.ts). */
export { VOCABS }

/** The component declarations for a live app that shipped without a manifest. */
export let repairManifest = (source: string): string => {
  let doc: unknown
  try {
    doc = JSON.parse(source)
  } catch {
    throw refuse('arguments', 'repair_vocab must be a JSON document')
  }
  if (
    !object(doc) ||
    Object.keys(doc).filter((k) => k != '$speaks').length != 1 ||
    !object(doc.$defs) ||
    !Object.keys(doc.$defs).length ||
    Object.values(doc.$defs).some((def) =>
      !object(def) || !object(def.properties) ||
      Object.keys(def).some((key) =>
        !['description', 'properties'].includes(key)
      )
    )
  ) {
    throw refuse(
      'arguments',
      `repair_vocab declares components with properties under $defs — ${EXAMPLE}`,
    )
  }
  return source
}

/**
 * An app's `vocab.json` as one document: a JSON Schema 2020-12 document with
 * `$defs`, which is the one form a manifest is written in. A manifest of
 * bare component names declares no `$` keyword, and is refused in a sentence
 * naming the shape.
 *
 * It is checked here rather than at the load: anything a property cannot hold
 * is refused. A name the platform already declares is the deploying host's to
 * refuse at the doors a new manifest comes through (workers/yak vocab.ts
 * `unsaid`), because this one also reads what a store already holds. Its
 * permission and owner names are checked where its store's words are composed
 * (workers/yak vocab.ts `appDoc`).
 *
 * `file` is what a refusal calls it — the app may have written it as `.json` or
 * `.yml` (workers/yak tools.ts `spelled`), and the sentence has to name the
 * file they are looking at.
 *
 * `"tools": false`, `"models": "open"`, `"rtc": "open"` and `"blob"` are the
 * words a manifest says about itself rather than about a component, so each is
 * lifted off and carried on the document. `tools: false` synthesizes no tools
 * for its kinds (./app-commands.ts); a boolean tells it from a component named
 * `tools`, which is an object of properties like any other. `models` and `rtc`
 * are each {@link OPENS}: who may spend the space's budget through the
 * app. `blob` is which uploads the app takes (@yaks/blob `Accepts`), checked
 * where bytes come in, and its `floor` who may upload them (app-authority.ts
 * `floorsOf`). `join` is who may join the app by being listed in its own rows
 * ({@link joinErrors}). `packages` is the one the person never writes here: a
 * deploy lifts it off package.json's `"platform"` dependencies (workers/yak
 * vocab.ts `stated`), and the store speaks their words.
 *
 * `kinds` names the app's shapes (@yaks/vocab, kinds.ts): each kind's `is`
 * components and what a whole one also carries. A manifest without it has a
 * kind for each component, as every manifest written before it did.
 *
 * A `$defs` entry marked `"tool": true` is one of the app's commands, not a
 * component: it is left out here and read by @yaks/tools/declared `parseTools`, so a
 * store's vocabulary holds components alone.
 */
export let manifest = (source: unknown, file = 'vocab.json'): VocabDoc => {
  let said = source
  if (typeof said == 'string') {
    try {
      said = said.trim() ? read(said, file) : {}
    } catch (e) {
      throw refuse('arguments', `${(e as Error).message} — ${EXAMPLE}`)
    }
  }
  if (said == null) said = {}
  if (!object(said)) {
    throw refuse('arguments', `${file} is an object — ${EXAMPLE}`)
  }
  let held: Record<string, unknown>
  try {
    held = vocabFormat.read(said)
  } catch (error) {
    let why = (error as Error).message.replace(/^Lens: /, '')
    throw refuse('arguments', `${file}: ${why}`)
  }
  let off = typeof held.tools == 'boolean' ? held.tools : undefined
  if (held.local !== undefined && typeof held.local != 'boolean') {
    throw refuse('arguments', `${file}: "local" is a boolean`)
  }
  let opens = Object.entries(OPENS).filter(([word]) => held[word] !== undefined)
  for (let [word, act] of opens) {
    let said = held[word]
    if (said !== 'open' && said !== 'members') {
      throw refuse(
        'arguments',
        `${file}: "${word}" is "open" (anyone who may write this app may ` +
          `${act}) or "members" (only its members may, which is what ` +
          `leaving it out says)`,
      )
    }
  }
  if (held.blob !== undefined) {
    // `floor` is who may upload, a word of the platform's rather than of the
    // bytes (@yaks/blob), so it is checked here and the rest there.
    let { floor, ...accepts } = object(held.blob) ? held.blob : {}
    let wrong = [
      ...acceptsErrors(object(held.blob) ? accepts : held.blob),
      ...floor === undefined || isFloor(floor)
        ? []
        : ['floor is person, viewer, editor or owner: who may upload'],
    ]
    if (wrong.length) {
      throw refuse('arguments', `${file}: "blob": ${wrong.join('; ')}`)
    }
  }
  if (held.join !== undefined) {
    let wrong = joinErrors(held.join, held.$defs)
    if (wrong.length) {
      throw refuse('arguments', `${file}: "join": ${wrong.join('; ')}`)
    }
  }
  let packages = held.packages
  if (
    packages !== undefined &&
    (!Array.isArray(packages) || packages.some((p) => typeof p != 'string'))
  ) {
    throw refuse('arguments', `${file}: "packages" is a list of package names`)
  }
  let body = Object.fromEntries(
    Object.entries(held).filter(([k]) =>
      !(k == 'tools' && off !== undefined) && !(k in OPENS) && k != 'blob' &&
      k != 'join' && k != 'packages' && k != 'local'
    ),
  )
  let keys = Object.keys(body).filter((k) => k != '$speaks')
  if (
    ('components' in body && !('$defs' in body)) ||
    (keys.length && !keys.some((k) => k.startsWith('$')))
  ) {
    throw refuse(
      'arguments',
      `${file}: ${'components' in body ? 'components' : keys.join(', ')} — ` +
        `a manifest is a JSON Schema document. Declare components under $defs.` +
        `\n${EXAMPLE}\nSee "Declaring components in vocab.json" in the guide (${GUIDE}).`,
    )
  }
  let doc = body as VocabDoc
  let kinds = doc.kinds as Record<string, KindDecl> | undefined
  if (kinds !== undefined) {
    let wrong = kindErrors(kinds)
    if (wrong.length) {
      throw refuse('arguments', `${file}: "kinds": ${wrong.join('; ')}`)
    }
  }
  if (doc.$defs) {
    doc = {
      ...doc,
      $defs: Object.fromEntries(
        Object.entries(doc.$defs)
          .filter(([, s]) => s?.tool !== true)
          .map(([name, s]) => [name, mine(s, !kinds)]),
      ),
    }
  }
  if (kinds) {
    doc = {
      ...doc,
      kinds: Object.fromEntries(
        Object.entries(kinds).map(([name, d]) => [name, kindOf(d)]),
      ),
    }
  }
  if (off !== undefined) doc = { ...doc, tools: off }
  if (held.local === true) doc = { ...doc, local: true }
  for (let [word] of opens) doc = { ...doc, [word]: held[word] }
  if (held.blob !== undefined) doc = { ...doc, blob: held.blob }
  if (held.join !== undefined) doc = { ...doc, join: held.join }
  if (packages?.length) {
    doc = { ...doc, packages: [...new Set(packages)].sort() }
  }
  let errs = [...storable(doc), ...floored(doc)]
  if (errs.length) throw refuse('arguments', `${file}: ${errs.join('; ')}`)
  return doc
}

/** Whether a manifest names a permission, an owner or a `turn` source, whose
 * names resolve only in the words its store composes ({@link owned}). */
/// owns({ $defs: { note: { personal: 'by' } } }) -> true
/// owns({ $defs: { note: { type: 'object' } } }) -> false
export let owns = (doc: VocabDoc): boolean =>
  Object.values(doc.$defs ?? {}).some((s) =>
    s?.permit !== undefined || s?.personal !== undefined ||
    typeof s?.readers == 'object' ||
    Object.values(s?.properties ?? {}).some((p) =>
      (p as PropSchema).turn !== undefined
    )
  )

/** Refuses a manifest in `file` whose permission and owner names do not
 * resolve in `vocab`, the words its store composes, by the rules its load
 * reads them with (@yaks/member), so a manifest the store could not load is
 * refused in one sentence before it opens. */
export let owned = (vocab: Vocab, file = 'vocab.json'): void => {
  let errors = [
    ...permitted(vocab),
    ...unowned(vocab),
    ...conditioned(vocab),
    ...unturned(vocab),
  ]
  if (errors.length) throw refuse('arguments', `${file}: ${errors.join('; ')}`)
}

/** What an app's store speaks beside its plugins' words, its manifest's
 * components shadowing theirs: the meta vocabulary, the lenses' words and
 * the hosted session lens, the manifest, and the effects its notices run. */
export let appDocs = (doc: VocabDoc): VocabDoc[] => [
  metaDoc,
  ...lensDocs,
  sessionLens,
  doc,
  noticeEffects(doc),
]
