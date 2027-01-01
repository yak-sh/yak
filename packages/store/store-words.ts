// The vocabulary each kind of store speaks, plus an app's own declarations.
// The host names the stores' plugins and lends the vocabulary each one loads.
import {
  commandRef as call,
  refusalWords as adviceWords,
} from '@yaks/tools/errors'
import { refuse } from '@yaks/tools/arguments'
import { type Host, url } from '@yaks/platform/host'
import {
  changed,
  grammarWord,
  type KindDecl,
  metaDoc,
  missingComponent,
  type PropSchema,
  rulesIn,
  same,
  type Vocab,
  type VocabDoc,
} from '@yaks/vocab'
import { ELSEWHERE } from './app-words.ts'
import { appLending } from '@yaks/platform/config'
import { match, mixed, writes } from '@yaks/graph/declared'
import { GOVERNED } from '@yaks/member'
import { FLOORS } from '@yaks/member/app-authority'
import { mixedBinding } from '@yaks/query'
import { declaredLenses, lensPaths, retainedLenses } from '@yaks/lens'
import { vocabsOf } from '@yaks/host/vocabs'
import {
  type Taken,
  type Words,
  wordsOf as composed,
  type WordsOpts,
} from '@yaks/host/words'
import { selected } from '@yaks/host/documents'
import { dependencies, Unplanned } from '@yaks/esbuild/dependencies'
import type { Config } from '@yaks/host/config'
import type { VocabFacet } from '@yaks/host'
import { nounsIn } from '@yaks/vocab/runtime'
import { once } from '@yaks/fp'
import { appDocs, GUIDE, manifest, owned, owns } from './manifest.ts'
import {
  appKeywords,
  componentsOf,
  declares,
  grownBy,
  metaKeywords,
  packagesOf,
  teach,
  wordOf,
  words,
} from './manifest-words.ts'

// What no rule an app declares may write. Its output joins a write past the
// guard, and an editor may release one, so it would hand them what only an
// owner writes; and a `step` it stored would act as whoever's write set it off.
let WITHHELD = [
  ...GOVERNED,
  ...Object.keys(FLOORS).filter((word) => FLOORS[word] == 'owner'),
  'step',
]

let appOptions: WordsOpts = { implicit: false, keywords: appKeywords }
let metaOptions: WordsOpts = { implicit: false, keywords: metaKeywords }

/** The kinds of store the platform keeps. */
export type StoreKind = 'app' | 'directory' | 'git'

/** What a host lends: each store's plugins, and every package's vocabulary by
 * the name a config gives it. */
export type StoreHost = {
  stacks: Record<StoreKind, Config>
  facets: Record<string, VocabFacet>
}

/** The manifest a store keeps after a deploy, and what moved. */
export type Grown = {
  doc: VocabDoc
  dropped: string[]
  added: string[]
  kept: string[]
  retyped: string[]
}

/** What the stores speak, and an app's manifest read against it. */
export type StoreWords = {
  storeWords: (kind: StoreKind, own?: VocabDoc[]) => Words
  lent: (packages: string[], mine?: Iterable<string>) => Taken<'vocab'>
  lentDocs: (doc: VocabDoc) => VocabDoc[]
  gone: (dropped: string[], manifest: VocabDoc) => string[]
  coreDocs: () => VocabDoc[]
  platformDocs: () => VocabDoc[]
  gitDocs: () => VocabDoc[]
  groupLines: (report: (error: Error) => void) => Record<string, string>
  platformVocab: () => Vocab
  gitVocab: () => Vocab
  reserved: () => string[]
  wordAdvice: (
    word: string,
  ) => ReturnType<typeof adviceWords> | undefined
  taught: (
    message: string,
    env?: Host,
    own?: string[],
    released?: boolean,
  ) => ReturnType<typeof adviceWords>
  grew: (
    was: VocabDoc,
    next: VocabDoc,
    rows?: (name: string, prop?: string) => number,
  ) => Grown
  appDoc: (source: unknown, file?: string) => VocabDoc
  unsaid: (
    doc: VocabDoc,
    held?: VocabDoc,
    file?: string,
    accepted?: string[],
  ) => VocabDoc
  shapeOf: (name: string) => string[] | undefined
  stated: (
    source: string | null,
    file?: string,
    pkg?: string | null,
  ) => VocabDoc
  unlent: (
    doc: VocabDoc,
    held?: VocabDoc,
    file?: string,
    accepted?: string[],
  ) => VocabDoc
  unmixed: (doc: VocabDoc, file?: string) => VocabDoc
  meant: (said: unknown) => VocabDoc
  appWords: (source?: unknown) => Words
  appVocab: (source?: unknown) => Vocab
}

/** The stores' words over what the host lends. */
export let storesOf = ({ stacks, facets }: StoreHost): StoreWords => {
  let configured: Record<StoreKind, Taken<'vocab'>> = {
    app: vocabsOf(stacks.app, facets),
    directory: vocabsOf(stacks.directory, facets),
    git: vocabsOf(stacks.git, facets),
  }
  /** The configured declarations, with an optional graph-owned vocabulary. */
  let storeWords = (kind: StoreKind, own?: VocabDoc[]): Words =>
    composed(configured[kind], own, kind == 'app' ? appOptions : metaOptions)

  // Every name an app store speaks before its own words and its dependencies':
  // the configured packages' and the meta vocabulary.
  let everywhere = once(() =>
    new Set(
      storeWords('app', [metaDoc]).docs.flatMap((d) =>
        Object.keys(d.$defs ?? {})
      ),
    )
  )
  // The components a package's `./vocab` lends a store: the ones a store keeps.
  // A page-only one (`sync: none`) never reaches a store, and a page composes it
  // itself (@yaks/ux `kitDocs`); a `_` one is a store's own machinery (its
  // journal, its lenses), which the platform turns on; and a package's tools,
  // rules and effects stay with the processes its configuration binds.
  let lendingOf = (pkg: string): VocabFacet => {
    let facet = facets[pkg]
    let shared = appLending[pkg]
    return !shared ? facet : {
      ...facet,
      docs: [
        ...facet?.docs ?? [],
        ...shared.flatMap(({ use, words }) =>
          selected(facets[use]?.docs ?? [], words, use)
        ),
      ],
    }
  }

  let entriesOf = (pkg: string) =>
    (lendingOf(pkg)?.docs ?? []).flatMap((d) => Object.entries(d.$defs ?? {}))
      .filter(([name, s]) =>
        s?.component === true && s.sync != 'none' && !name.startsWith('_')
      )

  /**
   * What an app's `"platform"` dependencies add to its store, as the configured
   * packages are added (`configured`): each package's `./vocab` components, less
   * every name the store already speaks (`mine` names the app's own). A
   * dependency adds words and never changes one: an extension stays only where
   * it extends a word one of these packages lends. A package can also lend
   * shared words from another package's vocabulary.
   */
  let lent = (
    packages: string[],
    mine: Iterable<string> = [],
  ): Taken<'vocab'> => {
    if (!packages.length) return []
    let held = new Set([...everywhere(), ...mine])
    let lending = new Set(
      packages.flatMap((pkg) =>
        entriesOf(pkg).filter(([name, s]) =>
          s?.extends !== true && !held.has(name)
        ).map(([name]) => name)
      ),
    )
    // A word two dependencies both lend (one shares it from the other, as
    // @yaks/workflow does @yaks/session's `claim`) is lent once, by the first.
    let given = new Set<string>()
    return packages.flatMap((pkg): Taken<'vocab'> => {
      let entries = entriesOf(pkg)
      let own = entries.filter(([name, s]) =>
        s?.extends !== true && !held.has(name) && !given.has(name)
      ).map(([name]) => name)
      own.forEach((name) => given.add(name))
      let names = [
        ...own,
        ...entries.filter(([name, s]) =>
          s?.extends === true && lending.has(name)
        )
          .map(([name]) => name),
      ]
      return names.length
        ? [[lendingOf(pkg), {}, pkg, [...new Set(names)], ['vocab']]]
        : []
    })
  }
  let pluginsOf = (doc: VocabDoc): Taken<'vocab'> => [
    ...configured.app,
    ...lent(packagesOf(doc), declares(doc)),
  ]
  /** The documents an app's dependencies lend its store, as {@link lent} picks
   * them: for a reader composing the words of several apps at once. */
  let lentDocs = (doc: VocabDoc): VocabDoc[] =>
    lent(packagesOf(doc), declares(doc)).flatMap(([v, , pkg, names]) =>
      selected(v.docs ?? [], names, pkg).map((d) => ({ ...d, label: pkg }))
    )

  /** Which of the words a store let go of are gone from what it speaks: an
   * emptied word a dependency of `manifest` lends is still spoken, because the
   * store let go of its own declaration for the package's (T-6778). */
  let gone = (dropped: string[], manifest: VocabDoc): string[] => {
    let lends = new Set(
      lentDocs(manifest).flatMap((d) => Object.keys(d.$defs ?? {})),
    )
    return dropped.filter((name) => !lends.has(name))
  }

  // Existing readers ask for a store's documents; these are projections of its
  // configuration, shared with the assembly rather than maintained lists. Each is
  // composed when first asked for and kept for the isolate (storeWords), so a
  // cold start composes no vocabulary its request never reads (T-37974).
  let coreDocs = () => storeWords('app').docs
  let platformDocs = () => storeWords('directory').docs
  let gitDocs = () => storeWords('git').docs
  // The one-line description of each command group a yaks.app tool is typed
  // under, from every document this worker loads: the stores' words and each
  // package's own (facets). A group described two ways is reported and left
  // out; every other line still shows.
  let groupLines = (
    report: (error: Error) => void,
  ): Record<string, string> =>
    nounsIn(
      [
        ...coreDocs(),
        ...platformDocs(),
        ...gitDocs(),
        ...Object.values(facets).flatMap((f) => f.docs ?? []),
      ],
      report,
    )
  let platformVocab = (): Vocab => storeWords('directory').vocab
  let gitVocab = (): Vocab => storeWords('git').vocab
  /** Every word the platform says, sorted: a new manifest declares none. Its
   * rules and effects are among them, since a store refuses either declared
   * twice. */
  let reserved = once((): string[] =>
    [
      ...new Set(
        [...coreDocs(), ...platformDocs(), ...gitDocs()]
          .filter((d) => d.reserved !== false)
          .flatMap((d) => words(d).map(([name]) => name)),
      ),
    ].sort()
  )
  // The words only yaks.app's directory says: a space, its plan, its spending,
  // its connections. No app's store holds one, and none may declare it.
  let directoryOnly = once(() => {
    let core = new Set(componentsOf(coreDocs()))
    return new Set(componentsOf(platformDocs()).filter((c) => !core.has(c)))
  })
  /** Where a word only the directory says lives, when an app's store is asked
   * for it: what this store answers instead of declaring it, which the reserved
   * name forbids. Undefined for any other word. */
  let directoryAdvice = (
    word: string,
  ): ReturnType<typeof adviceWords> | undefined => {
    if (!directoryOnly().has(word)) return
    let where = `.${word} is a word of yaks.app's own directory`
    if (word == 'deploy' || word == 'commit') {
      return adviceWords(
        `${where}, not of an app's store. Use `,
        call('app_versions', { app: '<space>/<app>' }),
        ' to see the live version, and the release history with each Git commit. Call ',
        call('app_list', {}),
        ' if you need the app slug.',
      )
    }
    if (word == 'recovery') {
      return adviceWords(
        `${where}, which holds a space’s recovery keys. Open the space’s ` +
          'Connections page, at yaks.app/manage/<space>/connections, to see ' +
          'them. No app’s store holds them, and no vocab.json may declare it.',
      )
    }
    return adviceWords(
      `${where}, where the platform ` +
        'keeps spaces, people, plans, spending and connections. No app’s store ' +
        'holds it, and no vocab.json may declare it. ',
      call('graph_query'),
      ' reads apps’ own rows, whose words ',
      call('graph_schema', {}),
      ' lists. ',
      call('app_list', { space: '<space>' }),
      " says a space's plan, its spending and its model and voice budget, and ",
      call('connection_list', { space: '<space>' }),
      ' its connections.',
    )
  }

  /** Where something a caller asked a store for is kept, when no store's
   * component holds it: the tool or the rows to read instead. Every refusal of
   * an undeclared word asks this, one store's or a read's across many. */
  let wordAdvice = (
    word: string,
  ): ReturnType<typeof adviceWords> | undefined =>
    directoryAdvice(word) ??
      (Object.hasOwn(ELSEWHERE, word)
        ? adviceWords(ELSEWHERE[word])
        : undefined)

  /** A refusal of an undeclared word, `no component called recipe`, ended with where
   * a word of the caller's own comes from (`teach`): true and useless on its
   * own otherwise. A word the platform says elsewhere, a word of the query
   * grammar, any other refusal, and one already taught are left as they are. */
  let taught = (
    message: string,
    env: Host = {},
    own?: string[],
    released = true,
  ): ReturnType<typeof adviceWords> => {
    let word = missingComponent(message)
    let elsewhere = word && wordAdvice(word)
    if (elsewhere) {
      let said = message.replace(/ (?:— |\(closest declared: ).*$/s, '')
      return adviceWords(`${said} — `, elsewhere)
    }
    let teaches = /^(no component called \w|unknown component)/.test(message) &&
      !(word && grammarWord(word)) &&
      !message.includes(url(env, '/docs.md'))
    return adviceWords(
      teaches
        ? message.replace(
          / — no property has that name either.*$/s,
          '',
        ) + teach(env, own, released)
        : message,
    )
  }

  /**
   * The manifest a store keeps after a deploy. A word the new manifest stopped
   * naming — a whole component, or one property of a component it still names —
   * leaves when nothing is stored under it, so the store holds one shape and not
   * the old one beside the new (M-17871); a word something is stored under stays
   * declared, because those values are the record of what it is. A type is held
   * the same way: a property whose type changed is refused while any row holds a
   * value there, because those values were written under the old type, and one
   * that holds nothing takes the new type. `rows` counts what a component holds,
   * or with a property, how many of its rows hold a value there — the store's
   * question, since only it has the tables.
   *
   * It also says what moved, because a rename is otherwise silent: the manifest
   * reads as one word while the store holds two until the old one's values have
   * moved (C-32652 item 4). `added` is every property this manifest planted, a
   * retyped one included; `kept` is every property the store still declares that
   * this manifest did not name; `dropped` is every component and `comp.prop`
   * that left; `retyped` is every empty `comp.prop` whose column the store sheds
   * so it stands again at its new type.
   *
   * A `"platform"` dependency ({@link lent}) is held the same way: one the
   * manifest stopped naming stays while a component it lent holds rows, and its
   * empty components are `dropped` when it leaves.
   */
  let grew = (
    was: VocabDoc,
    next: VocabDoc,
    rows: (name: string, prop?: string) => number = () => 1,
  ): Grown =>
    growing(was, next, rows, (name, prop, had) => {
      if (rows(name, prop)) {
        throw refuse(
          'arguments',
          `vocab.json: ${name}.${prop} is already ${
            wordOf(had)
          } — a property keeps the type its rows were written under, so ` +
            `declare it as ${wordOf(had)} again, or give the new type a ` +
            'property name of its own beside it',
        )
      }
    })

  // The components a manifest's `"platform"` dependencies lend its store.
  let lendsOf = (doc: VocabDoc): Record<string, PropSchema> =>
    Object.fromEntries(
      lentDocs(doc).flatMap((d) => Object.entries(d.$defs ?? {}))
        .filter(([, s]) => s?.extends !== true),
    )

  let growing = (
    was: VocabDoc,
    next: VocabDoc,
    rows: (name: string, prop?: string) => number,
    retype: (name: string, prop: string, had: PropSchema) => void,
  ): Grown => {
    next = retainedLenses(was, next)
    let sources = declaredLenses(next) ? new Set(lensPaths(next)) : null
    let theirs = next.$defs ?? {}
    let lends = lendsOf(next)
    let grown = grownBy(was, theirs, lends, rows, retype)
    was = grown.was
    let mine = was.$defs ?? {}
    let delta = changed(was, next)
    // A whole view carries its retired membership in the lens declaration.
    // Property renames still need their source component's stored membership.
    let dropped = delta.dropped.filter((n) =>
      !n.includes('.') && !rows(n) &&
      ![...sources ?? []].some((p) => p.startsWith(`${n}.`))
    )
    let defs: Record<string, PropSchema> = { ...mine }
    // What the grown words moved, of a component that stays.
    let stays = (p: string) => !dropped.includes(p.split('.')[0])
    let added = grown.added.filter(stays)
    let retyped = grown.retyped.filter(stays)
    dropped.push(...grown.dropped.filter(stays))
    for (let name of dropped) delete defs[name]
    for (let [name, schema] of Object.entries(theirs)) {
      if (
        schema.lens === true || schema.effect === true || schema.rule === true
      ) {
        defs[name] = schema
        continue
      }
      let props: Record<string, PropSchema> = { ...mine[name]?.properties }
      for (let prop of Object.keys(props)) {
        if (
          !delta.dropped.includes(`${name}.${prop}`) || rows(name, prop)
        ) {
          continue
        }
        delete props[prop]
        dropped.push(`${name}.${prop}`)
      }
      for (let [prop, s] of Object.entries(schema.properties ?? {})) {
        let had = props[prop]
        if (had && delta.retyped.includes(`${name}.${prop}`)) {
          retype(name, prop, had)
          retyped.push(`${name}.${prop}`)
        }
        if (!had || !same(had, s)) added.push(`${name}.${prop}`)
        props[prop] = s
      }
      defs[name] = { ...schema, properties: props }
    }
    // What the store holds that neither the manifest nor a dependency says.
    let kept = Object.entries(defs).flatMap(([name, s]) =>
      Object.keys(s.properties ?? {})
        .filter((prop) =>
          !(prop in (theirs[name]?.properties ?? {})) &&
          !(prop in (lends[name]?.properties ?? {}))
        )
        .map((prop) => `${name}.${prop}`)
    )
    // A dependency the next manifest stopped naming is held as a word is: it
    // stays while a component it lent holds rows, so a rollback to a release
    // that named fewer packages serves what is stored; one whose components
    // hold nothing leaves, and their tables with it.
    let packages = packagesOf(next)
    for (let pkg of packagesOf(was)) {
      if (packages.includes(pkg)) continue
      let [lending] = lent([pkg], Object.keys(defs))
      let words = (lending?.[3] ?? []).filter((name) =>
        entriesOf(pkg).some(([n, s]) => n == name && s.extends !== true)
      )
      if (words.some((name) => rows(name))) packages = [...packages, pkg]
      else dropped.push(...words)
    }
    let doc: VocabDoc = { ...next, $defs: defs }
    if (packages.length) doc.packages = packages.toSorted()
    return { doc, dropped, added, kept, retyped }
  }

  /**
   * An app's `vocab.json` as one document ({@link manifest}), whose permission
   * and owner names resolve in the vocabulary its store composes.
   */
  let appDoc = (source: unknown, file = 'vocab.json'): VocabDoc => {
    let doc = manifest(source, file)
    // A companion can be supplied by the platform, so permission and owner names
    // resolve in the same composed vocabulary the store will hold: a manifest
    // the store could not load never deploys.
    if (owns(doc)) {
      owned(composed(pluginsOf(doc), [doc], appOptions).vocab, file)
    }
    return doc
  }
  /**
   * A new manifest, refused if it declares a component the platform already declares
   * ({@link reserved}) — all of them at once, before anything is planted: a
   * manifest refused one name at a time is probed one deploy at a time, and every
   * probe that got through left a component behind for good (C-32624 item 1).
   * The refusal offers the shapes available in app stores and lists every
   * reserved word, so the caller can choose a name from the answer alone.
   *
   * `held` is what the app holds already ({@link held}), and a word it holds stays
   * the app's: the list moves whenever the platform's vocabularies do, and an app
   * that declared a word before the platform said it keeps deploying it. A
   * stored manifest is never held to this, so a store wakes whatever the list
   * has become since.
   * `accepted` names the words of an immutable release already admitted by the
   * platform. Installing, updating or restoring it inherits those words even
   * where this store has never held them.
   */
  let unsaid = (
    doc: VocabDoc,
    held: VocabDoc = {},
    file = 'vocab.json',
    accepted: string[] = [],
  ): VocabDoc => {
    let taken = Object.keys(doc.$defs ?? {})
      .filter((n) =>
        reserved().includes(n) && !(n in (held.$defs ?? {})) &&
        !accepted.includes(n)
      )
    let unknown = unnamed(doc)
    if (unknown.length) {
      throw refuse(
        'arguments',
        `${file}: "kinds" names ${unknown.join(', ')}, which neither ${file} ` +
          'nor the platform declares — declare each in $defs, or use a word ' +
          `every app's store has (doc, alias); how to declare a kind: call ` +
          `guide with page components, or ${GUIDE}`,
      )
    }
    if (taken.length) {
      let had = taken.flatMap((n) => {
        let props = shapeOf(n)
        return props ? [`${n}{${props.join(', ')}}`] : []
      })
      let reuse = had.length
        ? `To use the platform's ${had.join(', ')} as declared, remove ${
          had.length == 1 ? 'its declaration' : 'their declarations'
        } from ${file}. `
        : ''
      let meant = taken.flatMap((n) => {
        let said = meaningOf(n)
        return said ? [`the platform's ${n}: ${said.replace(/\.+$/, '')}`] : []
      })
      throw refuse(
        'arguments',
        `${file}: ${taken.join(', ')} ${
          taken.length == 1 ? 'is a component' : 'are components'
        } the platform already declares${
          meant.length ? ` (${meant.join('; ')})` : ''
        }. ${reuse}` +
          'Rename any conflicting declaration you keep to an app-specific name, ' +
          `such as trip_${taken[0]}. ` +
          'The platform reserves these names so a name means the same thing in every store. ' +
          `The reserved names: ${reserved().join(' ')} (the ` +
          `guide's "Reserved component names", ${GUIDE})`,
      )
    }
    return doc
  }

  // The components a manifest's kinds name that its store would not speak: not
  // its own, not the platform's, and lent by none of its dependencies.
  let unnamed = (doc: VocabDoc): string[] => {
    let kinds = Object.entries((doc.kinds ?? {}) as Record<string, KindDecl>)
    if (!kinds.length) return []
    let spoken = new Set([
      ...everywhere(),
      ...declares(doc),
      ...lentDocs(doc).flatMap((d) => Object.keys(d.$defs ?? {})),
    ])
    let named = kinds.flatMap(([name, k]) => [
      ...k.is ?? [name],
      ...Object.keys(k.with ?? {}),
    ])
    return [...new Set(named.filter((c) => !spoken.has(c)))]
  }

  // What the platform says a reserved component is, from its declaration.
  let meaningOf = (name: string): string | undefined => {
    let defs = [...coreDocs(), ...platformDocs(), ...gitDocs()]
      .flatMap((d) => d.$defs?.[name] ?? []) as {
        component?: boolean
        description?: unknown
      }[]
    let def = defs.find((d) => d.component === true) ?? defs[0]
    return typeof def?.description == 'string' ? def.description : undefined
  }

  /** The properties of a component every app's store already has, or nothing
   * for a word only the platform's own stores speak. */
  let shapeOf = (name: string): string[] | undefined => {
    let def = coreDocs().find((d) => d.reserved !== false && d.$defs?.[name])
      ?.$defs?.[name]
    if (!def || def.tool === true || def.lens === true) return
    return Object.keys(def.properties ?? {})
  }

  /**
   * An app's declaration as its files say it: its `vocab.json` (or `.yml`), and
   * the packages its package.json names as `"platform"` dependencies, whose
   * code the compile hands its pages and whose words its store speaks
   * ({@link lent}). package.json is read as the compile reads it (@yaks/esbuild
   * `dependencies`) and refused in the same words; `packages` is said nowhere
   * else, so a manifest saying it is refused too.
   */
  let stated = (
    source: string | null,
    file = 'vocab.json',
    pkg: string | null = null,
  ): VocabDoc => {
    let doc = appDoc(source ?? {}, file)
    if (doc.packages) {
      throw refuse(
        'arguments',
        `${file}: "packages" — a store speaks the words of the packages ` +
          'package.json names as "platform" dependencies, and that is said ' +
          'nowhere else: drop it here',
      )
    }
    let named: Record<string, string>
    try {
      named = dependencies(pkg)
    } catch (e) {
      if (e instanceof Unplanned) throw refuse('arguments', e.message)
      throw e
    }
    let packages = Object.keys(named).filter((n) => named[n] == 'platform')
    return packages.length ? { ...doc, packages: packages.sort() } : doc
  }

  /**
   * A manifest, refused if it declares a word one of its `"platform"`
   * dependencies lends, or if two of them lend one word: a store speaks one of
   * each, and in it the app's own word would hide the package's. Two
   * dependencies are refused by the composition itself (@yaks/vocab
   * `loadVocab`), which names the word and both packages.
   *
   * `held` and `accepted` are {@link unsaid}'s: a word the store already held as
   * its own beside the same dependency stays its own when that package later
   * says it too, and so does every word of a release already admitted.
   */
  let unlent = (
    doc: VocabDoc,
    held: VocabDoc = {},
    file = 'vocab.json',
    accepted: string[] = [],
  ): VocabDoc => {
    let packages = packagesOf(doc)
    if (!packages.length) return doc
    let mine = new Set(declares(doc))
    let kept = (name: string, pkg: string) =>
      accepted.includes(name) ||
      name in (held.$defs ?? {}) && packagesOf(held).includes(pkg)
    for (let [, , pkg, names = []] of lent(packages)) {
      let twice = entriesOf(pkg).find(([name, s]) =>
        s?.extends !== true && names.includes(name) && mine.has(name) &&
        !kept(name, pkg)
      )?.[0]
      if (twice) {
        throw refuse(
          'arguments',
          `${file}: ${twice} is declared twice, by ${pkg} and by ${file} — ` +
            `package.json names ${pkg} as a "platform" dependency, and its ` +
            `words are this app's store's too: rename ${twice}, or drop ${pkg}`,
        )
      }
    }
    try {
      appWords(doc)
    } catch (e) {
      // Only the dependencies' to answer for when the app's own words stand.
      appWords({ ...doc, packages: [] })
      throw refuse('arguments', `package.json: ${(e as Error).message}`)
    }
    return doc
  }

  /**
   * A manifest, refused if one of its rules uses a variable as an entity in one
   * place and as a plain value in another (@yaks/graph `mixed`): its store could
   * never run that rule, and every write the rule watches would fail with it.
   * So is one that writes what only an owner may ({@link WITHHELD}).
   */
  let unmixed = (doc: VocabDoc, file = 'vocab.json'): VocabDoc => {
    let { vocab } = appWords(doc)
    let withheld = WITHHELD.flatMap((word) => {
      let own = doc.$defs?.[word]
      let comp = own && own.extends !== true ? undefined : vocab.comp(word)
      return comp ? [[word, comp] as const] : []
    })
    for (let { name, match: source } of rulesIn(doc)) {
      let plan = match(source)
      for (let written of writes(plan)) {
        let comp = vocab.comp(written)
        let word = comp && withheld.find(([, c]) => c === comp)?.[0]
        if (word) {
          throw refuse(
            'arguments',
            `Rule ${name} in ${file} writes ${word}. A rule runs on ` +
              `everyone's writes, so it can't write ${word}: write that row ` +
              'directly, as someone allowed to.',
          )
        }
      }
      let held = mixed(plan, vocab)
      if (held) {
        throw refuse(
          'arguments',
          `In rule ${name} in ${file}, ${mixedBinding(held)}`,
        )
      }
    }
    return doc
  }

  /**
   * What a store's `/vocab` answered, as the document it means — and an empty
   * document where it cannot be read at all. A door reading a vocabulary is
   * reading it to say something else (which words are in reach, which kinds an
   * app holds, what a batch may write), so one store with an answer nothing can
   * parse reads as an app with no words of its own rather than a failed request.
   * {@link appDoc} is the door a deploy comes through, where a refusal is the
   * whole point.
   */
  let meant = (said: unknown): VocabDoc => {
    try {
      return appDoc(said)
    } catch {
      return {}
    }
  }

  /**
   * The core documents under an app's own words: each word the app declares is
   * left out of them, so in its store the app's word is the one home.
   *
   * Every door a new manifest comes through refuses a platform word
   * ({@link unsaid}), so an app declares one only where it held the word before
   * the platform said it. The app's word stays what its rows were written under,
   * and what the platform means by the name is absent from that one store: a
   * reader of it asks the vocabulary for what it reads (`cost.dollars`), never
   * for the name alone.
   */
  /**
   * One app's whole vocabulary: the core documents plus its own `vocab.json`,
   * loaded into the `Vocab` a Store reads its DDL, routing and admission out of.
   * The source is the file as written — text or already parsed — and an app that
   * declares nothing gets the core alone. A word the app declares is its own
   * even where the core says it too ({@link beneath}).
   *
   * A vocabulary never changes once loaded, and the core it is built on dwarfs an
   * app's own words, so it is loaded once per declaration and shared: every app
   * that declares nothing, the same `vocab.json` deployed again, and the two
   * declarations a deploy diffs (graph.ts `#prepared`, the `/vocab` door) all
   * read one loaded vocabulary. Keyed by the validated declaration, so a bad one
   * still refuses ({@link appDoc}) and is never kept.
   */
  let appVocabs = new Map<string, Words>()
  let appWords = (source: unknown = {}): Words => {
    let doc = appDoc(source)
    let key = JSON.stringify(doc)
    let held = appVocabs.get(key)
    if (held) {
      appVocabs.delete(key)
      appVocabs.set(key, held)
      return held
    }
    let v = composed(
      pluginsOf(doc),
      appDocs(doc),
      appOptions,
    )
    appVocabs.set(key, v)
    if (appVocabs.size > 64) appVocabs.delete(appVocabs.keys().next().value!)
    return v
  }
  let appVocab = (source: unknown = {}): Vocab => appWords(source).vocab

  return {
    storeWords,
    lent,
    lentDocs,
    gone,
    coreDocs,
    platformDocs,
    gitDocs,
    groupLines,
    platformVocab,
    gitVocab,
    reserved,
    wordAdvice,
    taught,
    grew,
    appDoc,
    unsaid,
    shapeOf,
    stated,
    unlent,
    unmixed,
    meant,
    appWords,
    appVocab,
  }
}
