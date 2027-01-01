/** Behavior trials score tool actions in an isolated native session. The case
 * supplies fixture replies and the expected actions. Only tool declarations
 * and replies enter the session.
 * @module
 */
import { share } from './count.ts'
import type { Bundle, Comp } from '@yaks/graph'
import type { Tool } from '@yaks/model'
import { type AppScore, CHECKS, takes } from './uses.ts'

export type MatchAction = {
  tool: string
  args?: Record<string, unknown>
  contains?: Record<string, string>
}

export type Fixture = {
  args?: Record<string, unknown>
  /** Pieces the call's string or array arguments hold, as an action's
   * `contains`: a reply that depends on what the call writes. */
  contains?: Record<string, string>
  after?: MatchAction[]
  reply: string
  /** Characters of numbered filler lines after the reply: a long answer,
   * such as a log, that the case's file need not hold. */
  bulk?: number
}

/// filler(60) -> 'line 1: nothing to report\nline 2: nothing to report\nline 3: nothing to report'
/** At least `n` characters of numbered lines that say nothing. */
export let filler = (n: number): string => {
  let lines: string[] = []
  for (let at = 1, size = 0; size < n; at++) {
    let line = `line ${at}: nothing to report`
    lines.push(line)
    size += line.length + 1
  }
  return lines.join('\n')
}

/** Who keeps an attempt's context under its window: the harness's summary
 * checkpoint, the model with its own `drop`, `summarize` and `expand` and no
 * checkpoint, or both. */
export type Compacts = 'harness' | 'model' | 'both'

export type Behavior = {
  tools: (Tool & { fixtures: Fixture[] })[]
  /** The conversation before the case's message: each earlier message of the
   * person's and the replies it got, already answered when the case begins. */
  earlier?: { said: string; answered: string[] }[]
  /** The person's next message, given once the session's first tool call has
   * returned: words that arrive while its turn is still at work. */
  then?: string
  /** Whose words the case's messages are, by name, as a person's are named;
   * without it they come from an unknown sender. */
  by?: string
  /** The person's messages after the case's, each given once the session has
   * settled after the one before: a long session. */
  turns?: string[]
  /** The context window the attempt's model is given, in tokens, so a long
   * session reaches its limit in a few turns. */
  window?: number
  /** The output tokens each of the attempt's requests may make, 768 without
   * it: more for a case whose replies write whole files, such as an app. */
  output?: number
  /** The model requests the attempt is measured over. Without it an attempt
   * may make six, and one cut off there is incomplete; with it, reaching the
   * limit ends the attempt, so `1` scores the first response's tool calls. */
  requests?: number
  require: { label: string; action: MatchAction; after?: MatchAction[] }[]
  forbid?: { label: string; action: MatchAction }[]
  /** Questions a judge model answers yes or no about this one attempt, read
   * on its own: what it said and the calls it made. A yes is what good work
   * gets; anything else is a miss under the check's `label`. */
  judged?: Judged[]
  /** A prompt-writing case: the message is a transcript of an agent going
   * wrong, the attempt edits that agent's persona, and the persona it leaves
   * is scored on other cases of the suite. */
  rewrite?: Rewrite
}

/** One question a judge answers about an attempt, yes where it did well. */
export type Judged = { label: string; question: string }

/// judging('Write a brief.', { reply: 'Do X.', actions: [] }, 'Does it say why?').includes('Does it say why?') -> true
/** What a judge is asked about one attempt: the message the agent was given,
 * what it did and said, and one question to answer yes or no. */
export let judging = (
  prompt: string,
  did: { reply: string; actions: Action[] },
  question: string,
): string =>
  [
    'An AI agent was given this message:',
    `<message>\n${prompt}\n</message>`,
    ...did.actions.length
      ? [
        'It made these tool calls, in order:',
        `<calls>\n${
          did.actions.map((a) =>
            `${a.name} ${JSON.stringify(a.args)}${a.ok ? '' : ' (refused)'}`
          ).join('\n')
        }\n</calls>`,
      ]
      : [],
    'It replied:',
    `<reply>\n${did.reply}\n</reply>`,
    `Question: ${question}`,
    'Answer with the single word yes or no, then one sentence saying why.',
  ].join('\n\n')

/// [yes('Yes. It says why.'), yes('**No**, it lists steps.'), yes('Hard to say')] -> [true, false, false]
/** A judge's answer is a yes only where it begins with one. */
export let yes = (said: string): boolean => /^\W*yes\b/i.test(said)

/** The persona a prompt-writing case hands over, as it stood when its agent
 * went wrong, the keys of the suite's cases the edited persona is scored on,
 * and the keys of cases it is also scored on that the transcript never shows
 * (`held`), so an edit that patches only the failure shown scores no better
 * than one that keeps the agent good everywhere. */
export type Rewrite = { persona: string; cases: string[]; held?: string[] }

/** A case an edited persona is scored on: its key, its message and its
 * spec, `held` when it is held out of what the editing agent saw. */
export type Scoring = {
  key: string
  text: string
  spec: Behavior
  held?: boolean
}

/** The tool a prompt-writing attempt edits its persona with. */
export let EDIT = 'persona_edit'

/// edited('a b a', { old: 'b', new: 'c' }) -> 'a c a'
/// edited('a b a', { old: 'a', new: 'c' }) -> undefined
/// edited('a b a', { old: 'z', new: 'c' }) -> undefined
/** A text with its one occurrence of `old` replaced by `new`: nothing where
 * `old` is missing or ambiguous. */
export let edited = (
  text: string,
  { old, new: by }: { old: string; new: string },
): string | undefined => {
  let at = text.indexOf(old)
  if (!old || at < 0 || text.indexOf(old, at + 1) >= 0) return
  return text.slice(0, at) + by + text.slice(at + old.length)
}

/// rewritten('a b', [{ name: 'persona_edit', args: { old: 'b', new: 'c' }, ok: true }, { name: 'persona_edit', args: { old: 'a', new: '' }, ok: false }]) -> 'a c'
/** The persona a prompt-writing attempt left: its edits that succeeded, in
 * order, over the persona it was handed. */
export let rewritten = (persona: string, actions: Action[]): string =>
  actions.filter((a) => a.ok && a.name == EDIT).reduce(
    (text, a) =>
      edited(text, { old: String(a.args.old), new: String(a.args.new) }) ??
        text,
    persona,
  )

/** A tool call a trial session made, named as its call{name} is. */
export type Action = {
  name: string
  args: Record<string, unknown>
  ok: boolean
}

/** What an attempt did: its calls and requests, and how its context went:
 * the most input one request carried (`peak`), the window its model was
 * given (`window`), and how many summaries the harness wrote
 * (`checkpoints`). */
export type Trace = {
  actions: Action[]
  requests: number
  incomplete?: string
  peak?: number
  window?: number
  checkpoints?: number
}

/// context({ actions: [], requests: 4, peak: 9000, window: 8000, checkpoints: 1 }, { input_tokens: 20000 })
///   -> '4 requests, 5000 input per request, peak 9000 of a 8000-token window, 1 checkpoint'
/// context({ actions: [], requests: 2 }, {}) -> undefined
/** How an attempt's context went, where its trace says. */
export let context = (t: Trace, usage: Comp): string | undefined =>
  t.peak == null ? undefined : [
    `${t.requests} requests`,
    `${
      Math.round(Number(usage.input_tokens ?? 0) / t.requests)
    } input per request`,
    `peak ${t.peak}${t.window ? ` of a ${t.window}-token window` : ''}`,
    `${t.checkpoints ?? 0} checkpoint${t.checkpoints == 1 ? '' : 's'}`,
  ].join(', ')

let field = (value: unknown, key: string): unknown =>
  value == null ? undefined : (value as Record<string, unknown>)[key]

let includes = (value: unknown, pattern: unknown): boolean => {
  if (Array.isArray(pattern)) {
    return Array.isArray(value) && value.length == pattern.length &&
      pattern.every((item, at) => includes(value[at], item))
  }
  if (pattern && typeof pattern == 'object') {
    return !!value && typeof value == 'object' &&
      Object.entries(pattern).every(([key, item]) =>
        includes(field(value, key), item)
      )
  }
  return value === pattern
}

// A list holds a piece as an item of its own, or inside an object item's
// text, such as a file's content among app_files' files.
let holds = (value: unknown[], piece: string) =>
  value.some((v) =>
    v === piece ||
    (!!v && typeof v == 'object' && JSON.stringify(v).includes(piece))
  )

let held = (args: Action['args'], contains: Record<string, string> = {}) =>
  Object.entries(contains).every(([key, piece]) => {
    let value = args[key]
    return typeof value == 'string'
      ? value.includes(piece)
      : Array.isArray(value) && holds(value, piece)
  })

let matches = (action: Action, rule: MatchAction) =>
  action.name == rule.tool && includes(action.args, rule.args ?? {}) &&
  held(action.args, rule.contains)

let did = (actions: Action[], rule: MatchAction) =>
  actions.some((a) => a.ok && matches(a, rule))

/// reply([{ args: {}, after: [{ tool: 'app_files', contains: { files: '@yaks/ui' } }], reply: 'kit' }, { reply: 'own' }], [{ name: 'app_files', args: { files: [{ path: 'package.json', content: '{"@yaks/ui": "platform"}' }] }, ok: true }], {}) -> 'kit'
/// reply([{ args: {}, after: [{ tool: 'app_files', contains: { files: '@yaks/ui' } }], reply: 'kit' }, { reply: 'own' }], [], {}) -> 'own'
/// reply([{ contains: { files: '@yaks/ui' }, reply: 'kit' }, { reply: 'own' }], [], { files: [{ path: 'main.tsx', content: "import { Button } from '@yaks/ui'" }] }) -> 'kit'
/** The reply of the first fixture whose arguments match and hold its
 * `contains`, and whose `after` actions the attempt already made. */
export let reply = (
  fixtures: Fixture[],
  actions: Action[],
  args: Action['args'],
): string | undefined => {
  let f = fixtures.find((f) =>
    includes(args, f.args ?? {}) && held(args, f.contains) &&
    (f.after ?? []).every((rule) => did(actions, rule))
  )
  return f && (f.bulk ? f.reply + '\n' + filler(f.bulk) : f.reply)
}

export let grade = (
  spec: Behavior,
  trace: Trace,
): { missing: string[]; forbidden: string[] } => ({
  missing: spec.require.filter(({ action, after }) =>
    !trace.actions.some((a, at) =>
      a.ok && matches(a, action) &&
      (after ?? []).every((rule) => did(trace.actions.slice(0, at), rule))
    )
  ).map(({ label }) => label),
  forbidden: (spec.forbid ?? []).filter(({ action }) =>
    trace.actions.some((a) => matches(a, action))
  ).map(({ label }) => label),
})

export let behaviorOf = (b?: Bundle): boolean =>
  (b?.round as Comp | undefined)?.behavior === true

/** What an attempt came to: `pass`, or each check it missed. `unjudged` is
 * the labels of the case's judged checks a judge did not answer yes to. */
export let status = (
  spec: Behavior,
  trace: Trace,
  unjudged: string[] = [],
): string => {
  let { missing, forbidden } = grade(spec, trace)
  if (trace.incomplete) return `incomplete (${trace.incomplete})`
  missing = [...missing, ...unjudged]
  if (!missing.length && !forbidden.length) return 'pass'
  return [
    ...missing.map((label) => `missing ${label}`),
    ...forbidden.map((label) => `attempted ${label}`),
  ].join(', ')
}

type Cold = { app: string; odd: { line: string; why?: string }[] }

// How many of a variant's built apps take each check, of those it applies to,
// how many draw no tic, and how many lines a cold reader found odd in each it
// read.
let apps = (scores: AppScore[], colds: Cold[]): string[] =>
  scores.length || colds.length
    ? [`apps: ${
      [
        ...Object.entries(CHECKS).flatMap(([key, label]) => {
          let on = scores.map((s) => s[key as keyof typeof CHECKS])
            .filter((v) => v != null)
          return on.length
            ? [`${label} ${on.filter((v) => v).length}/${on.length}`]
            : []
        }),
        ...scores.length
          ? [
            `no AI tics ${
              scores.filter((s) => !s.tics?.length).length
            }/${scores.length}`,
          ]
          : [],
        ...colds.length ? [oddPerApp(colds)] : [],
      ].join(', ')
    }`]
    : []

/// oddPerApp([{ app: 'a', odd: [{ line: 'x' }, { line: 'y' }] }, { app: 'b', odd: [] }]) -> '1 odd line per app (2 in 2 apps)'
/** The lines a cold reader found odd, per app it read. */
export let oddPerApp = (colds: Cold[]): string => {
  let n = colds.reduce((sum, c) => sum + c.odd.length, 0)
  let per = Math.round(n / colds.length * 10) / 10
  return `${per} odd line${
    per == 1 ? '' : 's'
  } per app (${n} in ${colds.length} app${colds.length == 1 ? '' : 's'})`
}

// What a cold reader found odd in one attempt's app, a line each.
let oddOf = (c?: Cold) =>
  c
    ? c.odd.map(({ line, why }) =>
      `\n  odd: ${JSON.stringify(line)}${why ? ` (${why})` : ''}`
    ).join('')
    : ''

/** What a returned attempt counts toward its variant's passes, as passed of
 * tried: a behavior attempt is one pass or one miss, and a benchmark run's
 * score (`output{passed, total}`) is its questions; nothing for an attempt
 * still to be returned. */
/// counted({ output: { behavior: 'pass' } }) -> [1, 1]
/// counted({ output: { behavior: 'missing read' } }) -> [0, 1]
/// counted({ output: { passed: 21, total: 30 } }) -> [21, 30]
/// counted({}) -> undefined
export let counted = (w: Comp): [number, number] | undefined => {
  let out = w.output as Comp | undefined
  if (out?.behavior != null) return [out.behavior == 'pass' ? 1 : 0, 1]
  if (typeof out?.total == 'number') return [Number(out.passed ?? 0), out.total]
}

/// result({ output: { passed: 3, total: 4, tokens: 900, was: 1000, cases: { 'two-asks': 'pass' } } })
///   -> '3/4 passed, persona 900 tokens (was 1000)\n  two-asks: pass'
/// result({ output: { passed: 1, total: 1, tokens: 9, was: 8, cases: { a: 'pass' }, held: { passed: 0, total: 1, cases: { b: 'missing read' } } } })
///   -> '1/1 passed, 0/1 held out, persona 9 tokens (was 8)\n  a: pass\n  b (held out): missing read'
/** What an attempt's line says it came to: a prompt-writing attempt's
 * persona size, and what each case scored it made, held-out ones apart. */
export let result = (w: Comp): string => {
  let out = w.output as Comp | undefined
  if (out?.behavior != null) return String(out.behavior)
  let n = counted(w)
  if (!n) return 'pending'
  let held = out?.held as Comp | undefined
  let persona = out?.tokens == null
    ? ''
    : `, persona ${out.tokens} tokens (was ${out.was})`
  let lines = (cases: unknown, tag = '') =>
    Object.entries((cases ?? {}) as Record<string, unknown>)
      .map(([key, said]) => `\n  ${key}${tag}: ${said}`).join('')
  return `${n[0]}/${n[1]} passed${
    held ? `, ${held.passed}/${held.total} held out` : ''
  }${persona}${lines(out?.cases)}${lines(held?.cases, ' (held out)')}`
}

/// grew([{ output: { tokens: 9, was: 8, held: { passed: 1, total: 2 } } }, { output: { tokens: 5, was: 8, held: { passed: 2, total: 2 } } }])
///   -> ', 3/4 held out, persona -1 tokens mean (-3 to +1)'
/// grew([{ output: { behavior: 'pass' } }])
///   -> ''
/** What a variant's prompt-writing attempts came to beyond their passes:
 * the held-out cases' passes and how much each persona grew. */
export let grew = (ws: Comp[]): string => {
  let outs = ws.map((w) => w.output as Comp | undefined)
    .filter((o) => o?.tokens != null) as Comp[]
  if (!outs.length) return ''
  let held = outs.flatMap((o) => o.held ? [o.held as Comp] : [])
  let heldLine = held.length
    ? `, ${held.reduce((n, h) => n + Number(h.passed), 0)}/${
      held.reduce((n, h) => n + Number(h.total), 0)
    } held out`
    : ''
  let deltas = outs.map((o) => Number(o.tokens) - Number(o.was))
  let signed = (n: number) => `${n > 0 ? '+' : ''}${n}`
  let mean = Math.round(deltas.reduce((a, n) => a + n, 0) / deltas.length)
  return `${heldLine}, persona ${signed(mean)} tokens mean (${
    signed(Math.min(...deltas))
  } to ${signed(Math.max(...deltas))})`
}

export let behaviorTally = (
  all: Bundle[],
  label: (row: Bundle) => string,
): string => {
  let attempts = all.filter((row) => row.writing)
  let rows = new Map(all.map((row) => [row.entity.eid, row]))
  let variants = all.filter((row) => row.variant)
  return variants.map((variant) => {
    let group = attempts.filter((row) =>
      (row.writing as Comp).variant == variant.entity.eid
    )
    let lines = group.map((row) => {
      let w = row.writing as Comp
      let c = rows.get(String(w.case))!
      let { input_tokens, output_tokens, cached_tokens } =
        (row.usage ?? {}) as Comp
      let tokens = w.trace || row.usage
        ? ` (${input_tokens ?? '?'} input, ${output_tokens ?? '?'} output, ${
          cached_tokens ?? '?'
        } cached)`
        : ''
      let app = row.app_score as AppScore | undefined
      let cold = row.cold_read as Cold | undefined
      let kept = w.trace && context(w.trace as Trace, (row.usage ?? {}) as Comp)
      return {
        counted: counted(w),
        app,
        cold,
        line: `${label(c)} #${w.run ?? 1} — ${result(w)}${tokens}${
          kept ? `\n  ${kept}` : ''
        }${app ? `\n  ${takes(app)}` : ''}${oddOf(cold)}`,
      }
    })
    let sum = (key: string) =>
      group.reduce(
        (n, row) => n + Number((row.usage as Comp | undefined)?.[key] ?? 0),
        0,
      )
    let [passed, tried] = lines.reduce(
      ([k, n], l) => [k + (l.counted?.[0] ?? 0), n + (l.counted?.[1] ?? 1)],
      [0, 0],
    )
    let heading = `${label(variant)} — passed ${share([passed, tried])}${
      grew(group.map((row) => row.writing as Comp))
    }, ${sum('input_tokens')} input + ${sum('output_tokens')} output tokens (${
      sum('cached_tokens')
    } cached input)`
    return [
      heading,
      ...apps(
        lines.flatMap((l) => l.app ?? []),
        lines.flatMap((l) => l.cold ?? []),
      ),
      ...lines.map((l) => l.line),
    ]
      .join('\n')
  }).join('\n\n')
}
