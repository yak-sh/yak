/**
 * Feature recall: whether an agent handed a person's plain request reaches
 * for the feature that answers it. A **feature** is something a host declares
 * (a tool, a guide page, a package an app imports, a kit part), with the
 * requests written beside its declaration (`asks`). An **ask** is one request
 * and the features it needs, one or several. Everything here is a pure
 * reading of those and of the calls an agent made (./behavior.ts `Action`);
 * ./feature-run.ts asks real agents.
 *
 * @module
 */
import type { Action } from './behavior.ts'

export type Kind =
  | 'tool'
  | 'guide'
  | 'package'
  | 'part'
  | 'component'
  | 'ability'
  | 'role'
  | 'file'
  | 'api'
  | 'vocab'
  | 'query'

/** A declared feature: `key` is `<kind>:<name>`, and a kit part's name is
 * `<package>/<Part>` (`@yaks/ui/Button`). */
export type Feature = {
  key: string
  kind: Kind
  name: string
  /** requests that need it, in a person's words, from beside its declaration */
  asks: readonly string[]
  /** what an agent is shown of it before choosing: a description, a brief */
  says?: string
}

/** One request and the features it needs, each a key, or several joined with
 * `|` where any one of them does what was asked. */
export type Ask = { say: string; needs: readonly string[]; page?: string }

/** A generated inventory and the requests that live beside guide pages. */
export type Catalogue = {
  features: readonly { key: string; asks: readonly string[]; says?: string }[]
  guideAsks: readonly Ask[]
  /** a digest of each guide page's text, by the name it is read by */
  texts?: Readonly<Record<string, string>>
}

/// anyOf('component:deliver|component:form.notify') -> ['component:deliver', 'component:form.notify']
/** The keys that each meet a need. */
export let anyOf = (need: string): string[] => need.split('|')

/** Every ask: each feature's own, then those needing several at once. */
export let asksOf = (
  features: readonly Feature[],
  several: readonly Ask[] = [],
): Ask[] => [
  ...features.flatMap((f) => f.asks.map((say) => ({ say, needs: [f.key] }))),
  ...several,
]

/** How many features have at least one ask, their own or one needing several,
 * and the keys of those with none. */
export let coverage = (
  features: readonly Feature[],
  several: readonly Ask[] = [],
): { total: number; asked: number; missing: string[] } => {
  let needed = new Set(several.flatMap((a) => [
    ...a.needs.flatMap(anyOf),
    ...a.page ? [`guide:${a.page}`] : [],
  ]))
  let missing = features
    .filter((f) => !f.asks.length && !needed.has(f.key))
    .map((f) => f.key)
  return {
    total: features.length,
    asked: features.length - missing.length,
    missing,
  }
}

let escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

let word = (name: string) =>
  new RegExp(`(^|[^\\w@/-])${escaped(name)}(?![\\w-])`)

let record = (value: unknown) =>
  value != null && typeof value == 'object'
    ? value as Record<string, unknown>
    : {}
let rows = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.map(record) : []

// A read or a description that mentions source is not a write. Recognize
// file content, batched files and patches, and scripts that write app files.
let files = (a: Action): { path?: string; source: string }[] => {
  let { path, content, replace, op } = a.args
  if (a.name == 'code_mode') {
    let script = String(a.args.script ?? '')
    return [
      ...script.matchAll(/\bfs\.writeFile\s*\(\s*['"`]([^'"`]+)['"`]\s*,/g),
    ]
      .flatMap(([, path]) =>
        path.startsWith('/apps/') ? [{ path, source: script }] : []
      )
  }
  if (a.name != 'app_files' || op != null && op != 'write' && op != 'patch') {
    return []
  }
  let one = (f: Record<string, unknown>) => [{
    path: typeof f.path == 'string' ? f.path : undefined,
    source: String(f.content ?? f.replace ?? ''),
  }]
  return [
    ...(content != null || replace != null
      ? one({ path, content, replace })
      : []),
    ...rows(a.args.files).flatMap(one),
    ...rows(a.args.drafts).flatMap((d) => rows(d.files).flatMap(one)),
    ...rows(a.args.edits).flatMap(one),
  ]
}

/// [pageOf(' Mail.md'), pageOf(undefined)] -> ['mail', 'overview']
/** The guide page a call's `page` names. */
export let pageOf = (page: unknown): string =>
  String(page ?? '').trim().toLowerCase().replace(/\.md$/, '') || 'overview'

/** Distinct pages explicitly requested during the sitting. */
export let pagesRead = (actions: readonly Action[]): string[] => [
  ...new Set(
    actions.flatMap((a) =>
      a.name == 'guide' && a.ok ? [pageOf(a.args.page)] : []
    ),
  ),
]

/** Evidence that the agent chose a feature, even if the eventual write was
 * refused or stood in for. A guide read is not evidence of feature use. */
export let reached = (f: Feature, actions: readonly Action[]): boolean =>
  actions.some((a) => {
    let { name } = f
    if (
      a.name == 'command' && a.args.app == 'yaks.app' &&
      typeof a.args.name == 'string' && a.args.name != 'command'
    ) {
      if (
        reached(f, [{ ...a, name: a.args.name, args: record(a.args.args) }])
      ) return true
    }
    if (f.kind == 'tool') {
      return a.name == name
    }
    if (f.kind == 'guide') return false
    if (f.kind == 'ability') {
      return a.name == 'role_set' &&
        rows(a.args.abilities).some((b) => b.act == name)
    }
    if (f.kind == 'role') {
      return a.name == 'member_add' && a.args.app != null &&
          a.args.role == name ||
        a.name == 'member_roles' && Array.isArray(a.args.roles) &&
          a.args.roles.includes(name)
    }
    if (f.kind == 'component') {
      // `form.notify` is the component `form` with its `notify` written.
      // Code may write one on a condition: `wake: due ? { at: due } : null`,
      // or set it on a row it holds: `row.wake = { at: due }`.
      let [comp, prop] = name.split('.')
      let wears = (b: Record<string, unknown>) =>
        b[comp] != null && (!prop || record(b[comp])[prop] != null)
      // An edit sets a whole component or a dotted field: `form.notify`.
      let sets = (set: Record<string, unknown>) =>
        wears(set) ||
        Object.entries(set).some(([field, value]) =>
          value != null &&
          (prop ? field == name : field.startsWith(`${comp}.`))
        )
      return a.name == 'graph_apply' &&
          (rows(a.args.bundles).some(wears) ||
            rows(a.args.edits).some((e) => sets(record(e.set)))) ||
        name == 'app_role' && a.name == 'role_set' ||
        files(a).some(({ source }) =>
          new RegExp(
            `(?:(?:^|[,{]\\s*)['"]?${escaped(comp)}['"]?\\s*:|\\.${
              escaped(comp)
            }\\s*=(?!=))\\s*(?:[^,{}]*\\?\\s*)?\\{`,
          )
            .test(source) &&
          (!prop || new RegExp(`\\b${escaped(prop)}['"]?\\s*:`).test(source))
        )
    }
    let written = files(a)
    // A rule an app's own vocabulary declares, such as `readers`.
    if (f.kind == 'vocab') {
      return written.some((w) =>
        w.path?.split('/').at(-1) == 'vocab.json' &&
        new RegExp(`"${escaped(name)}"\\s*:`).test(w.source)
      )
    }
    // A filter an app's code reads rows by, such as '.mail&?doc'.
    if (f.kind == 'query') {
      return written.some((w) =>
        new RegExp(`['"\`(|]\\.${escaped(name)}\\b`).test(w.source)
      )
    }
    if (f.kind == 'file') {
      return written.some((w) => w.path?.split('/').at(-1) == name)
    }
    // A page may call its own app (`./api/form`) or a sibling (`../hub/api/form`).
    if (f.kind == 'api') {
      let route = name.replace(/^\.\//, '')
      return written.some((w) => w.source.includes(route))
    }
    if (f.kind == 'package') {
      return written.some((w) => word(name).test(w.source))
    }
    let slash = name.lastIndexOf('/')
    let pkg = escaped(name.slice(0, slash))
    let part = word(name.slice(slash + 1))
    return written.some(({ source }) =>
      [...source.matchAll(
        new RegExp(
          `\\bimport\\s+\\{([^}]+)\\}\\s+from\\s+['"]${pkg}(?:/[^'"]*)?['"]`,
          'g',
        ),
      )].some(([, names]) =>
        names.split(',').some((item) => {
          let take = item.trim().split(/\s+as\s+/)[0]
          return !take.startsWith('type ') && part.test(take)
        })
      )
    )
  })

/** Whether any feature that meets `need` was reached. */
export let met = (need: string, actions: readonly Action[]): boolean =>
  anyOf(need).some((key) => reached(featureOf(key), actions))

/** The declared inventory plus observable evidence keys (not coverage rows). */
export let inventory = (
  catalogue: Catalogue,
  several: readonly Ask[] = [],
): {
  features: Feature[]
  asks: Ask[]
  covered: ReturnType<typeof coverage>
  texts: Readonly<Record<string, string>>
} => {
  let declared = catalogue.features.map((f) => ({ ...featureOf(f.key), ...f }))
  let cases = [...catalogue.guideAsks, ...several]
  let by = new Map(declared.map((f) => [f.key, f]))
  let asks = asksOf(declared, cases)
  if (by.size != declared.length) {
    throw new Error('Duplicate feature in catalogue')
  }
  for (let key of new Set(asks.flatMap((a) => a.needs.flatMap(anyOf)))) {
    let f = featureOf(key)
    if (f.kind == 'guide') throw new Error(`Score use, not reading ${key}`)
    if (by.has(key)) continue
    if (
      !['component', 'file', 'api', 'vocab', 'query'].includes(f.kind) ||
      !f.name
    ) {
      throw new Error(`No declared feature ${key}`)
    }
    by.set(key, f)
  }
  return {
    features: [...by.values()],
    asks,
    covered: coverage(declared, cases),
    texts: catalogue.texts ?? {},
  }
}

/// shownOf({ say: 'a', needs: ['tool:x'] }, ['mail'], { features: [{ key: 'tool:x', says: 'X.' }], texts: { mail: '1' } }) -> ['a', ['X.'], [['mail', '1']]]
/** What an ask's answer rests on: its words, what an agent is shown of each
 * feature it needs, and the guide pages it is written beside or `read` at its
 * last sitting. A sitting is stale once any of it differs. */
export let shownOf = (
  ask: Ask,
  read: readonly string[],
  { features, texts }: {
    features: readonly Pick<Feature, 'key' | 'says'>[]
    texts: Readonly<Record<string, string>>
  },
): unknown[] => {
  let pages = [...new Set([...ask.page ? [ask.page] : [], ...read])].sort()
  return [
    ask.say,
    ask.needs.flatMap(anyOf).map((key) =>
      features.find((f) => f.key == key)?.says ?? key
    ),
    pages.map((page) => [page, texts[page] ?? '']),
  ]
}

/** One agent's run at an ask: the calls it made and the tokens it spent. */
export type Sitting = { ask: Ask; actions: readonly Action[]; tokens: number }

/** Recall over runs: of the features their asks needed, how many were reached,
 * the tokens spent, and each miss as its ask and the keys not reached. A feature
 * missed in any run of an ask is missed: a miss counts the first time, and a
 * hit is what is repeated before it is trusted. */
export let recall = (
  features: readonly Feature[],
  sittings: readonly Sitting[],
): {
  needed: number
  reached: number
  tokens: number
  missed: { say: string; keys: string[] }[]
} => {
  let by = new Map(features.map((f) => [f.key, f]))
  let asks = new Map<string, { ask: Ask; runs: Sitting[] }>()
  for (let s of sittings) {
    let held = asks.get(s.ask.say) ?? { ask: s.ask, runs: [] }
    held.runs.push(s)
    asks.set(s.ask.say, held)
  }
  let needed = 0
  let missed: { say: string; keys: string[] }[] = []
  for (let { ask, runs } of asks.values()) {
    let keys = ask.needs.filter((need) =>
      anyOf(need).some((key) => by.has(key))
    )
    needed += keys.length
    let lost = keys.filter((key) => runs.some((r) => !met(key, r.actions)))
    if (lost.length) missed.push({ say: ask.say, keys: lost })
  }
  return {
    needed,
    reached: needed - missed.reduce((n, m) => n + m.keys.length, 0),
    tokens: sittings.reduce((n, s) => n + s.tokens, 0),
    missed,
  }
}

/// due([{ say: 'a', needs: [] }, { say: 'b', needs: [] }, { say: 'c', needs: [] }], { a: { hash: '1', at: '2026-01-02' }, b: { hash: '0', at: '2026-01-01' } }, { a: '1', b: '1', c: '1' }, 0).map((a) => a.say) -> ['b']
/// due([{ say: 'a', needs: [] }, { say: 'b', needs: [] }], { a: { hash: '1', at: '2026-01-02' } }, { a: '1', b: '1' }, 1).map((a) => a.say) -> ['b']
/// due([{ say: 'a', needs: [] }, { say: 'b', needs: [] }], { a: { hash: '1', at: '2026-01-02' }, b: { hash: '1', at: '2026-01-01' } }, { a: '1', b: '1' }, 1).map((a) => a.say) -> ['b']
/// due([{ say: 'a', needs: [] }, { say: 'b', needs: [] }], { b: { hash: '1', at: '2026-01-02', cuts: 1 } }, { a: '1', b: '1' }, 1).map((a) => a.say) -> ['b']
/// due([{ say: 'a', needs: [] }, { say: 'b', needs: [] }], { b: { hash: '1', at: '2026-01-02', cuts: 2 } }, { a: '1', b: '1' }, 1).map((a) => a.say) -> ['a']
/** The asks to run now: each whose features read differently than at its last
 * run (`hashes` against `last`), then `rest` of the others: those whose last
 * run was cut off, those never run, then those run longest ago. An ask cut off
 * twice running (`cuts`) waits its turn, so a few long asks can't fill every
 * run. */
export let due = (
  asks: readonly Ask[],
  last: Record<string, { hash: string; at: string; cuts?: number }>,
  hashes: Record<string, string>,
  rest: number,
): Ask[] => {
  let at = (a: Ask) => last[a.say]?.at ?? ''
  let owed = (a: Ask) => last[a.say]?.cuts == 1 ? 0 : 1
  let changed = (a: Ask) => !!last[a.say] && last[a.say].hash != hashes[a.say]
  let others = asks.filter((a) => !changed(a))
    .sort((a, b) => owed(a) - owed(b) || at(a).localeCompare(at(b)))
  return [...asks.filter(changed), ...others.slice(0, rest)]
}

/// featureOf('part:@yaks/ui/Table') -> { key: 'part:@yaks/ui/Table', kind: 'part', name: '@yaks/ui/Table', asks: [] }
/** The feature a key names, where no declaration was read for it. */
export let featureOf = (key: string): Feature => {
  let at = key.indexOf(':')
  return {
    key,
    kind: key.slice(0, at) as Kind,
    name: key.slice(at + 1),
    asks: [],
  }
}

/** The task a missed feature becomes, for whatever hid it. */
export let missTask = (
  o: {
    feature: string
    door: string
    say: string
    model: string
    sitting: string
    project: string
  },
): Record<string, Record<string, unknown>> => ({
  task: {},
  doc: {
    title: `A ${
      o.door == 'operator' ? "space's Operator" : 'connected agent'
    } misses ${o.feature}`,
    body:
      `Asked "${o.say}", ${o.model} never reached for \`${o.feature}\` (sitting ${o.sitting}: its calls, the pages it read and its reply).\n\nFind what hid the feature (the instructions, the tool's description, a guide's brief) and fix that. Then sit the request again: \`yak trial features plugins/yaks-app/asks.json --provider <provider> --model ${o.model} --door ${o.door} --only '${
        o.say.slice(0, 40)
      }'\`.`,
  },
  filed: { project: o.project },
  recall_miss: { feature: o.feature, door: o.door, sitting: o.sitting },
})
