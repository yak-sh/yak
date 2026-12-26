/**
 * Feature recall: whether an agent handed a person's plain request reaches
 * for the feature that answers it. A **feature** is something a host declares
 * (a tool, a guide page, a package an app imports, a kit part), with the
 * requests written beside its declaration (`asks`). An **ask** is one request
 * and the features it needs, one or several. Everything here is a pure
 * reading of those and of the calls an agent made (./behavior.ts `Action`);
 * ./feature-run.ts asks real agents.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { asksOf, coverage, reached, recall } from '@yaks/trial/feature'
 *
 * let mail = { key: 'guide:mail', kind: 'guide', name: 'mail', asks: ['Email me each order'] } as const
 * let roles = { key: 'tool:role_set', kind: 'tool', name: 'role_set', asks: [] } as const
 * equal(coverage([mail, roles]), { total: 2, asked: 1, missing: ['tool:role_set'] })
 * let calls = [{ name: 'guide', args: { page: 'mail' }, ok: true }]
 * equal(reached(mail, calls), true)
 * equal(reached(roles, calls), false)
 * let [ask] = asksOf([mail, roles])
 * equal(recall([mail, roles], [{ ask, actions: calls, tokens: 900 }]), {
 *   needed: 1, reached: 1, tokens: 900, missed: [],
 * })
 * ```
 * @module
 */
import type { Action } from './behavior.ts'

export type Kind = 'tool' | 'guide' | 'package' | 'part'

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

/** One request and the keys of the features it needs. */
export type Ask = { say: string; needs: readonly string[] }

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
  let needed = new Set(several.flatMap((a) => a.needs))
  let missing = features
    .filter((f) => !f.asks.length && !needed.has(f.key))
    .map((f) => f.key)
  return {
    total: features.length,
    asked: features.length - missing.length,
    missing,
  }
}

let word = (name: string) =>
  new RegExp(
    `(^|[^\\w@/-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`,
  )

// A call's arguments as one text: what it wrote, read or asked for.
let text = (a: Action) => JSON.stringify(a.args)

/// reached({ key: 'tool:role_set', kind: 'tool', name: 'role_set', asks: [] }, [{ name: 'tool_load', args: { names: ['role_set'] }, ok: true }]) -> true
/// reached({ key: 'package:@yaks/maps', kind: 'package', name: '@yaks/maps', asks: [] }, [{ name: 'app_files', args: { content: '{"@yaks/maps-x": 1}' }, ok: true }]) -> false
/// reached({ key: 'part:@yaks/ui/Table', kind: 'part', name: '@yaks/ui/Table', asks: [] }, [{ name: 'app_files', args: { content: "import { Table } from '@yaks/ui'" }, ok: false }]) -> true
/** Whether an agent's calls reached for a feature: a tool by calling it or
 * loading it by name, a page by reading it with `guide`, a package by a call
 * that names it, a kit part by a call that names it and its package. A
 * refused call counts: it shows what the agent chose. */
export let reached = (f: Feature, actions: readonly Action[]): boolean => {
  if (f.kind == 'tool') {
    return actions.some((a) =>
      a.name == f.name || a.name == 'tool_load' && word(f.name).test(text(a))
    )
  }
  if (f.kind == 'guide') {
    return actions.some((a) =>
      a.name == 'guide' &&
      String(a.args.page ?? '').trim().toLowerCase().replace(/\.md$/, '') ==
        f.name
    )
  }
  if (f.kind == 'package') {
    return actions.some((a) => text(a).includes(f.name) && named(f.name, a))
  }
  let at = f.name.lastIndexOf('/')
  let pkg = f.name.slice(0, at)
  let part = word(f.name.slice(at + 1))
  return actions.some((a) => named(pkg, a) && part.test(text(a)))
}

// A package named whole: `@yaks/ui`, not `@yaks/ui-kit`; a subpath is it too.
let named = (pkg: string, a: Action) =>
  new RegExp(`${pkg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(
    text(a),
  )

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
    let keys = ask.needs.filter((key) => by.has(key))
    needed += keys.length
    let lost = keys.filter((key) =>
      runs.some((r) => !reached(by.get(key)!, r.actions))
    )
    if (lost.length) missed.push({ say: ask.say, keys: lost })
  }
  return {
    needed,
    reached: needed - missed.reduce((n, m) => n + m.keys.length, 0),
    tokens: sittings.reduce((n, s) => n + s.tokens, 0),
    missed,
  }
}

/// due([{ say: 'a', needs: [] }, { say: 'b', needs: [] }, { say: 'c', needs: [] }], { a: { hash: '1', at: '2026-01-02' }, b: { hash: '0', at: '2026-01-01' } }, { a: '1', b: '1', c: '1' }, 0).map((a) => a.say) -> ['b', 'c']
/// due([{ say: 'a', needs: [] }, { say: 'b', needs: [] }], { a: { hash: '1', at: '2026-01-02' }, b: { hash: '1', at: '2026-01-01' } }, { a: '1', b: '1' }, 1).map((a) => a.say) -> ['b']
/** The asks to run now: each never run, or whose features read differently
 * than at its last run (`hashes` against `last`), then the `rest` run longest
 * ago of the others, so every feature is seen again in a known number of
 * runs. */
export let due = (
  asks: readonly Ask[],
  last: Record<string, { hash: string; at: string }>,
  hashes: Record<string, string>,
  rest: number,
): Ask[] => {
  let changed = asks.filter((a) => last[a.say]?.hash != hashes[a.say])
  let same = asks.filter((a) => last[a.say]?.hash == hashes[a.say])
    .sort((a, b) => last[a.say].at.localeCompare(last[b.say].at))
  return [...changed, ...same.slice(0, rest)]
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
