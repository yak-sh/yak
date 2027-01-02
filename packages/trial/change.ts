/** A change to a text agents read, tried against what it replaced. The text is
 * a persona's own words, a document a persona contains, or a skill's
 * instructions. What runs is always what is live now against what was live
 * just before: the persona as worn with the part's old words, and as worn.
 *
 * The cases asked are the ones that bear on the part (./cases.ts,
 * ./bearing.ts): a critical case the part holds up, a regression case that
 * `checks` a behavior the part `shapes`, and, for a skill, each such case run
 * under the skill. Each is asked on the cheapest model it stands on. A case
 * counts as ./count.ts counts: the new words are worse at a case the old ones
 * passed once they miss it, and no worse only after their passes with no miss.
 *
 * Nothing here refuses the change or undoes it. Whoever made it is told
 * helped, hurt or no difference, with what the runs cost.
 * @module
 */
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { changed, voice, wear } from '@yaks/persona'
import { line } from '@yaks/query'
import { told } from './bearing.ts'
import { counted } from './behavior.ts'
import { type Standing, standings } from './cases.ts'
import { flip, PASSES, type Runs, share } from './count.ts'
import { type Evidence, evidence } from './evidence.ts'
import { address, load } from './round.ts'
import { type Asking, run, spent } from './run.ts'
import { named, type RoundFile, type Using } from './skill.ts'

let comp = (b: Bundle | undefined, key: string) => (b?.[key] ?? {}) as Comp
let str = (v: unknown) => v == null ? '' : String(v)
let uniq = <T>(xs: T[]): T[] => [...new Set(xs)]

/** One case to ask, and the model it is asked on. */
export type Asked = { case: Eid; model: string }

/// let stands = [{ case: 'c', stands: 'critical', on: ['big', 'small'], flips: [{ parts: ['a'], model: 'big' }, { parts: ['a'], model: 'small' }], why: '' }, { case: 'r', stands: 'regression', on: ['small'], flips: [], why: '' }, { case: 'x', stands: 'regression', on: ['small'], flips: [], why: '' }] as never
/// let all = { shapes: new Map([['a', ['b1']]]), checks: new Map([['r', ['b1']]]) }
/// let cost = (m: string) => m == 'big' ? 20 : 1
/// bearingOn(all, stands, ['a'], new Set(), cost) -> [{ case: 'c', model: 'small' }, { case: 'r', model: 'small' }]
/// bearingOn(all, stands, ['z'], new Set(['x'])) -> [{ case: 'x', model: 'small' }]
/** The critical and regression cases that bear on a part (named every way
 * the rows name it), each on the cheapest model it stands on: those the part
 * was shown to hold up, those checking a behavior it shapes, and those
 * `under` its skill. */
export let bearingOn = (
  all: Pick<Evidence, 'shapes' | 'checks'>,
  stands: Standing[],
  parts: string[],
  under: Set<Eid> = new Set(),
  cost: (model: string) => number = () => 0,
): Asked[] =>
  stands.flatMap((s) => {
    if (s.stands != 'critical' && s.stands != 'regression') return []
    let borne = s.flips.filter((t) => t.parts.some((p) => parts.includes(p)))
      .map((t) => t.model)
    let shaped = parts.some((p) =>
      (all.shapes.get(p) ?? []).some((b) => all.checks.get(s.case)?.includes(b))
    )
    let on = borne.length ? borne : shaped || under.has(s.case) ? s.on : []
    let [model] = uniq(on).sort((a, b) => cost(a) - cost(b))
    return model ? [{ case: s.case, model }] : []
  })

/** A case as a round file names it, and the model it is asked on. */
export type Planned = { key: string; skill: string; using: Using }

/// let files = rounds({ key: 'change-1', title: 'M-1', before: 'old', now: 'new', edit: { part: 'a', with: 'n' }, asked: [{ key: 'c', skill: 's', using: { provider: 'p', model: 'm' } }, { key: 'd', skill: 's', using: { provider: 'p', model: 'm' } }] })
/// files.map((f) => [f.key, f.bar, f.plan]) -> [['change-1-s-m', { against: 'change-1-s-m.before', drop: 0.1, rise: 0.2, probe: true }, { variants: ['change-1-s-m.before', 'change-1-s-m.now'], cases: ['c', 'd'], personas: [false] }]]
/// files[0].variants!.map((v) => [v.body, v.from, v.edits]) -> [['old', undefined, undefined], ['new', 'change-1-s-m.before', [{ part: 'a', with: 'n' }]]]
/** The round files of one change: for each skill and model its cases stand
 * under, the text before and the text now at each case. Its bar is a probe:
 * the change is already live, so a win adopts nothing. */
export let rounds = (o: {
  key: string
  title: string
  before: string
  now: string
  edit: { part: string; with: string }
  asked: Planned[]
}): RoundFile[] =>
  [
    ...Map.groupBy(
      o.asked,
      (a) =>
        [a.skill, a.using.provider, a.using.model, a.using.effort ?? ''].join(
          '|',
        ),
    ).values(),
  ].map((cases) => {
    let { skill, using } = cases[0]
    let key = [o.key, skill, using.model, ...using.effort ? [using.effort] : []]
      .join('-')
    let before = `${key}.before`, now = `${key}.now`
    return {
      key,
      title: `${o.title} changed: before against now`,
      skill,
      output: ['behavior'],
      behavior: true,
      using,
      bar: { against: before, drop: 0.1, rise: 0.2, probe: true },
      variants: [
        { key: before, title: `${o.title} as it was`, body: o.before },
        {
          key: now,
          title: `${o.title} as it is`,
          body: o.now,
          from: before,
          edits: [o.edit],
        },
      ],
      plan: {
        variants: [before, now],
        cases: uniq(cases.map((c) => c.key)),
        personas: [false],
      },
    }
  })

export type Verdict = 'helped' | 'hurt' | 'no difference' | "can't tell"

/** What one case's runs say of the change: the runs before, then now. */
export type Saw = { case: Eid; call: Verdict; runs: [Runs, Runs] }

/// let w = (variant: string, kase: string, behavior: string) => ({ entity: { eid: '' }, writing: { variant, case: kase, output: { behavior } } })
/// let pass = (variant: string, kase: string) => Array.from({ length: 2 }, () => w(variant, kase, 'pass'))
/// seen([...pass('b', 'c'), w('n', 'c', 'missing read'), ...pass('b', 'd'), ...pass('n', 'd'), w('b', 'e', 'no'), ...pass('n', 'e'), ...pass('b', 'f'), w('n', 'f', 'pass')], 'b', 'n', 2).map((s) => [s.case, s.call]) -> [['c', 'hurt'], ['d', 'no difference'], ['e', 'helped'], ['f', "can't tell"]]
/** What a round's attempts say at each case, the text `now` against the text
 * `before`. Where both miss there is no difference to tell. */
export let seen = (
  attempts: Bundle[],
  before: Eid,
  now: Eid,
  passes: number = PASSES,
): Saw[] =>
  [...Map.groupBy(attempts, (b) => str(comp(b, 'writing').case))].map(
    ([kase, rows]) => {
      let runs = (variant: Eid): Runs =>
        rows.filter((b) => comp(b, 'writing').variant == variant)
          .flatMap((b) => {
            let c = counted(comp(b, 'writing'))
            return c ? [c] : []
          })
          .reduce<Runs>((a, [k, n]) => [a[0] + k, a[1] + n], [0, 0])
      let was = runs(before), is = runs(now)
      let said = flip(is, was, passes)
      return {
        case: kase,
        runs: [was, is],
        call: said == 'worse'
          ? 'hurt'
          : said == 'better'
          ? 'helped'
          : said == 'no worse' || (!said && was[1] > 0 && is[1] > 0)
          ? 'no difference'
          : "can't tell",
      }
    },
  )

/// overall([{ call: 'helped' }, { call: 'hurt' }] as never) -> 'hurt'
/// overall([{ call: 'no difference' }, { call: "can't tell" }] as never) -> "can't tell"
/// overall([]) -> "can't tell"
/** The change in a word: hurt where any case is worse, helped where one is
 * better and none worse. */
export let overall = (saw: Pick<Saw, 'call'>[]): Verdict => {
  let any = (call: Verdict) => saw.some((s) => s.call == call)
  return any('hurt')
    ? 'hurt'
    : any('helped')
    ? 'helped'
    : saw.length && saw.every((s) => s.call == 'no difference')
    ? 'no difference'
    : "can't tell"
}

/// report({ title: 'M-1', saw: [{ case: 'c', call: 'hurt', runs: [[16, 16], [0, 1]] }, { case: 'd', call: 'no difference', runs: [[16, 16], [16, 16]] }], spent: 0.5, rounds: ['change-1-s-m'] })
///   -> 'The change to M-1 hurt: of 2 cases that bear on it, 1 is worse and 1 is no different. Worse: c (before 16/16 (up to 17% may miss), now 0/1 (up to 100% may miss)). It spent $0.50 at list price. Rounds: change-1-s-m (`yak trial tally`).'
/** What whoever made the change is told. */
export let report = (o: {
  title: string
  saw: Saw[]
  spent: number
  rounds: string[]
  name?: (kase: Eid) => string
  stopped?: string
}): string => {
  let name = o.name ?? ((e) => e)
  let of = (call: Verdict) => o.saw.filter((s) => s.call == call)
  let word = overall(o.saw)
  let counts = [
    [of('hurt'), 'worse'],
    [of('helped'), 'better'],
    [of('no difference'), 'no different'],
    [of("can't tell"), 'not told yet'],
  ].flatMap(([rows, label]) =>
    rows.length
      ? [`${rows.length} ${rows.length == 1 ? 'is' : 'are'} ${label}`]
      : []
  ).join(' and ').replace(/ and (?=.* and )/g, ', ')
  let shown = (label: string, rows: Saw[]) =>
    rows.length
      ? ` ${label}: ${
        rows.map((s) =>
          `${name(s.case)} (before ${share(s.runs[0])}, now ${
            share(s.runs[1])
          })`
        ).join('; ')
      }.`
      : ''
  return `The change to ${o.title} ${
    word == 'hurt'
      ? 'hurt'
      : word == 'helped'
      ? 'helped'
      : word == 'no difference'
      ? 'made no difference'
      : "can't be told yet"
  }: of ${o.saw.length} case${
    o.saw.length == 1 ? '' : 's'
  } that bear on it, ${counts}.${shown('Worse', of('hurt'))}${
    shown('Better', of('helped'))
  }${o.stopped ? ` It stopped at ${o.stopped}.` : ''} It spent $${
    o.spent.toFixed(2)
  } at list price. Rounds: ${o.rounds.join(', ')} (\`yak trial tally\`).`
}

/** One change to a text as the journal tells it: the words before and now,
 * the component they are kept in, and who wrote them through what. */
export type Change = {
  part: Eid
  comp: 'doc' | 'content'
  was: string
  now: string
  tx: Eid
  by?: Eid
  via?: Eid
}

type Reads = Pick<Graph, 'read' | 'get'>

/** The latest change to a part's words, or nothing where the journal holds no
 * words before them: a text just written has nothing to be tried against. */
export let latest = async (
  g: Reads,
  part: Eid,
): Promise<Change | undefined> => {
  let rows = await g.read(line`._change.target=${part} .limit=60`)
  let wrote = rows.flatMap((b) => {
    let c = comp(b, '_change')
    let body = (c.value as Comp | undefined)?.body
    return (c.component == 'doc' || c.component == 'content') &&
        typeof body == 'string'
      ? [{ comp: c.component as 'doc' | 'content', body, tx: str(c.tx) }]
      : []
  })
  if (!wrote.length) return
  let txs = new Map(
    (await g.get(uniq(wrote.map((w) => w.tx)), ['_tx'])).filter((b) => b)
      .map((b) => [b.entity.eid, comp(b, '_tx')]),
  )
  let seq = (tx: Eid) => Number(txs.get(tx)?.seq ?? 0)
  let [now, ...earlier] = wrote.sort((a, b) => seq(b.tx) - seq(a.tx))
  let was = earlier.find((w) => w.comp == now.comp && w.body != now.body)
  if (!was || was.body.trim() == now.body.trim()) return
  let { by, via } = txs.get(now.tx) ?? {}
  return {
    part,
    comp: now.comp,
    was: was.body,
    now: now.body,
    tx: now.tx,
    ...by ? { by: str(by) } : {},
    ...via ? { via: str(via) } : {},
  }
}

// The personas that say a document: those containing it, and, for a persona,
// those containing it or worn on it.
let above = async (g: Reads, eid: Eid): Promise<Eid[]> => {
  let [edges, based] = await Promise.all([
    g.read(line`.contains .edge.to=${eid} .fields=edge`),
    g.read(line`.persona.base=${eid} .fields=entity.eid`),
  ])
  let from = uniq(edges.map((e) => str(comp(e, 'edge').from)))
  let rows = from.length ? await g.get(from, ['persona']) : []
  return uniq([
    ...rows.filter((b) => b?.persona).map((b) => b.entity.eid).sort(),
    ...based.map((b) => b.entity.eid).sort(),
  ])
}

/** The persona a changed part is tried as worn by: the one whoever changed it
 * wears, where that says the part; else one that contains it, followed up to
 * a persona nothing else includes. */
export let wearer = async (
  g: Graph,
  part: Bundle,
  via?: Eid,
): Promise<Eid | undefined> => {
  let says = async (persona: Eid) => {
    let worn = await wear(g, g.vocab)(persona)
    return !!worn &&
      [worn.persona, ...worn.contains].some((b) =>
        b.entity.eid == part.entity.eid
      )
  }
  let [session] = via ? await g.get([via], ['session']) : []
  let own = str(comp(session, 'session').persona)
  if (own && await says(own)) return own
  let at = part.persona ? part.entity.eid : (await above(g, part.entity.eid))[0]
  for (let depth = 0; at && depth < 4; depth++) {
    let [up] = await above(g, at)
    if (!up || !await says(up)) break
    at = up
  }
  return at
}

/** What a change is tried as: the text an agent read before and reads now,
 * the names its part goes by in the rows, and the cases under its skill. */
export type Texts = {
  title: string
  before: string
  now: string
  parts: string[]
  under: Set<Eid>
}

/** The texts of a change, or nothing where no persona says the part or its
 * words read the same either way. */
export let texts = async (
  g: Graph,
  c: Change,
  all: Pick<Evidence, 'cells' | 'skills'>,
  id: (b: Bundle) => string = (b) => b.entity.eid,
): Promise<Texts | undefined> => {
  let [b] = await g.get([c.part])
  if (!b) return
  let title = str(comp(b, 'doc').title)
  let parts = [c.part, ...b.skill && title ? [`skill:${title}`] : []]
  if (b.skill && c.comp == 'content') {
    let skills = uniq([...all.skills.values()])
    let same = new Set(
      (skills.length ? await g.get(skills, ['doc']) : [])
        .filter((s) => s && str(comp(s, 'doc').title) == title)
        .map((s) => s.entity.eid),
    )
    return {
      title: `the ${title} skill`,
      before: c.was,
      now: c.now,
      parts,
      under: new Set(
        all.cells.filter((cell) =>
          [...cell.rounds].some((r) => same.has(all.skills.get(r)!))
        ).map((cell) => cell.case),
      ),
    }
  }
  let persona = await wearer(g, b, c.via)
  let worn = persona && await wear(g, g.vocab)(persona)
  if (!worn) return
  let say = voice(g.vocab)
  let now = say(worn), before = say(changed(worn, c.part, c.was))
  if (now == before) return
  return {
    title: `${id(b)} as ${id(worn.persona)} says it`,
    before,
    now,
    parts,
    under: new Set(),
  }
}

// Each model's price for a million tokens out, by the name with its effort a
// cell says it by; one with no price is the dearest.
let prices = async (g: Reads, models: string[]) => {
  let by = new Map<string, number>()
  for (let name of uniq(models.map((m) => m.split(' ')[0]))) {
    let [row] = await g.read(line`.model.name=${name} .limit=1 .fields=price`)
    by.set(name, Number(comp(row, 'price').output ?? Infinity))
  }
  return (model: string) => by.get(model.split(' ')[0]) ?? Infinity
}

// The provider, model and effort a case ran with on a model, by name, read
// from a variant or round that ran it so.
let usingOf = async (
  g: Reads,
  all: Pick<Evidence, 'cells'>,
  a: Asked,
): Promise<Using | undefined> => {
  let cells = all.cells.filter((c) => c.case == a.case && c.model == a.model)
  let ran = await g.get(
    uniq(cells.flatMap((c) => [c.variant, ...c.rounds])),
    ['using'],
  )
  for (let b of ran) {
    let u = comp(b, 'using')
    if (!u.provider || !u.model) continue
    let [p, m] = await g.get([str(u.provider), str(u.model)])
    let provider = str(comp(p, 'provider').name)
    let model = str(comp(m, 'model').name)
    let effort = str(u.effort)
    if (provider && [model, effort].filter(Boolean).join(' ') == a.model) {
      return { provider, model, ...effort ? { effort } : {} }
    }
  }
}

/** How a change's trial goes. */
export type Opts = {
  /** who answers a behavior attempt (./behavior-run.ts `fixtureAsking`) */
  asking: Asking
  /** the dollars at list price all its rounds may cost together */
  cap: number
  passes?: number
  /** say what would run, and write and ask nothing */
  dry?: boolean
  out?: (line: string) => void
  signal?: AbortSignal
  /** names a row in what is said (default its eid) */
  id?: (b: Bundle) => string
  /** the change to try, where it is not the journal's latest */
  change?: Change
}

/** What a change's trial came to: what to tell whoever made it, the knock
 * that tells them, or, where a plan had no room, why it waits (`waits`): its
 * attempts stay owed and the next run asks them. */
export type Trialed = { said: string; tell?: Bundle; waits?: string }

/** Try the latest change to `part`'s words against the words before it, on
 * the cases that bear on it. Nothing where the part has no earlier words or
 * no persona says it. Running it again asks only what is still owed. */
export let trialed = async (
  g: Graph,
  part: Eid,
  o: Opts,
): Promise<Trialed | undefined> => {
  let out = o.out ?? (() => {})
  let change = o.change ?? await latest(g, part)
  if (!change) return
  let all = await evidence(g)
  let text = await texts(g, change, all, o.id)
  if (!text) return
  let stands = standings(all, told(all, o.passes), o.passes)
  let wanted = bearingOn(all, stands, text.parts, text.under)
  let cost = await prices(g, wanted.map((a) => a.model))
  let asked = bearingOn(all, stands, text.parts, text.under, cost)
  let cases = new Map(
    (asked.length ? await g.get(asked.map((a) => a.case), ['alias']) : [])
      .filter((b) => b).map((b) => [b.entity.eid, str(comp(b, 'alias').name)]),
  )
  let planned: (Planned & { case: Eid })[] = []
  for (let a of asked) {
    let alias = cases.get(a.case) ?? ''
    let at = alias.lastIndexOf(':')
    let using = await usingOf(g, all, a)
    if (!alias.startsWith('case:') || at < 5 || !using) continue
    planned.push({
      case: a.case,
      key: alias.slice(at + 1),
      skill: alias.slice('case:'.length, at),
      using,
    })
  }
  let tell = (said: string): Trialed => ({
    said,
    ...change.via || change.by
      ? {
        tell: {
          entity: { eid: derivedEid(`change trial ${part} ${change.tx}`) },
          knock: { target: change.via ?? change.by, about: part },
          doc: { body: said },
        },
      }
      : {},
  })
  if (!planned.length) {
    // Nothing ran, so nobody is knocked: a line for whoever asked.
    return {
      said:
        `No case bears on ${text.title}, so its change ran nothing: no critical case was shown to need it, and no regression case checks a behavior it shapes (\`yak trial bearing\`).`,
    }
  }
  let key = `change-${
    derivedEid([part, change.was, change.now].join('|')).slice(0, 8)
  }`
  let files = rounds({
    key,
    title: text.title,
    before: text.before,
    now: text.now,
    edit: { part, with: change.now },
    asked: planned,
  })
  let name = (kase: Eid) => planned.find((p) => p.case == kase)?.key ?? kase
  if (o.dry) {
    return {
      said: files.map((f) =>
        `${f.key}: ${f.plan!.cases.join(', ')} on ${f.using!.provider}/${
          f.using!.model
        }${f.using!.effort ? ` ${f.using!.effort}` : ''}`
      ).join('\n'),
    }
  }
  let saw: Saw[] = [], cost$ = 0, stopped: string | undefined, left = 0
  for (let f of files) {
    let { round } = await load(g, f)
    let room = o.cap - cost$ - await spent(g, round)
    let ran = room > 0
      ? await run(g, round, {
        cap: room,
        asking: o.asking,
        passes: o.passes,
        out,
        signal: o.signal,
      })
      : undefined
    cost$ += await spent(g, round)
    if (!ran || ran.left) {
      stopped ??= ran?.stopped ?? 'the cap'
      left += ran?.left ?? 1
    }
    let [before, now] = await Promise.all(
      f.plan!.variants.map((v) => address(g, named.variant(f.skill, v))),
    )
    saw.push(
      ...seen(
        await g.read(line`.writing .writing.round=${round} *`),
        before!,
        now!,
        o.passes,
      ),
    )
  }
  // Calls left by anything but the cap are still owed: a plan with no room,
  // or a worker stopping. The cap is this change's whole allowance.
  if (left && stopped != 'the cap') {
    return { said: `waiting: ${stopped}`, waits: stopped }
  }
  return tell(
    report({
      title: text.title,
      saw,
      spent: cost$,
      rounds: files.map((f) => f.key),
      name,
      ...left ? { stopped } : {},
    }),
  )
}
