// Running the recall score (./recall.ts) as the standing suite's `recall`
// case. A round that plans the case (./suites/standing.json) owes one attempt
// at it per variant and run; this runs each: every question gets a fresh
// graph in memory holding its history as transcripts, and a native session on
// it, told the variant's instructions and the case's and offered only our
// read tools, asks the variant's model. A judge session then grades each
// answer with the benchmark's own prompt. Models are the providers the host
// lends, as for the round's behavior attempts.
//
// Each question's attempt is a `writing` in the detail round (./recall.ts
// `detail`) on a case per question, with a `grade` per verdict; their eids
// are derived from what they are, so running it again asks only what has no
// row yet, and a run cut short carries on. Once every question is graded, the
// score is written on the round's own attempt: `writing{round, case, variant,
// model, run, output{passed, total, by_type}}` with the `usage` and `cost` of
// all its questions, where the round's tally and verdict read it.
import { subpaths, used } from '@yaks/cli/config'
import { compose, type Host, type Served } from '@yaks/cli/host'
import * as fs from '@yaks/file/io'
import type { Bundle, Comp, Eid } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { agent } from '@yaks/harness'
import { graphTools, here, hosted } from '@yaks/harness/local'
import { MODEL, type Model } from '@yaks/model'
import { command } from '@yaks/process/command'
import { line } from '@yaks/query'
import {
  answer as answerOf,
  type Answered,
  answered,
  asked,
  attemptOf,
  caseOf,
  detail,
  grade,
  type Item,
  judging,
  NAME,
  type Published,
  reply,
  rows,
  sample,
  score,
  type Setup,
  type Tally,
  tally,
  told,
  TOOLS,
  USER,
  writing,
} from './recall.ts'
import { gather, keyed, unreturned } from './round.ts'
import { type Compacts, MANAGES } from './behavior.ts'
import { sessionTools } from '@yaks/session'
import paper from './recall-paper.json' with { type: 'json' }

/** Where LongMemEval-S is published (https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned). */
export let DATASET: string =
  'https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/resolve/main/longmemeval_s_cleaned.json'

/** What a graph a question is answered in is made of: transcripts and their
 * runner, and the read tools (@yaks/memory's beside the graph's own). The
 * host's providers join them (`answering`), since each marks the replies it
 * writes there with words of its own: claude{response_id, session_id}. */
let PLUGINS = [
  '@yaks/kernel',
  '@yaks/provenance',
  '@yaks/id',
  '@yaks/key',
  '@yaks/edge',
  '@yaks/blob',
  '@yaks/doc',
  '@yaks/effects',
  '@yaks/task',
  '@yaks/session',
  '@yaks/tools',
  '@yaks/model',
  '@yaks/context',
  '@yaks/persona',
  '@yaks/memory',
  '@yaks/harness',
]

/** How long one session may take before it counts as failed. */
let PATIENCE = 10 * 60_000

/** A run's settings. */
export type Recall = {
  /** LongMemEval-S's file (default ~/.cache/yak/recall, fetched when missing) */
  dataset?: string
  /** only this variant's attempts, by the key the round's file names it */
  variant?: string
  /** the model that judges every variant's answers (default sonnet), and
   * the provider it is asked on (default claude) */
  judge?: string
  judging?: string
  /** sessions at once */
  jobs?: number
  /** models by provider, in place of those the host lends */
  providers?: Record<string, Model>
  log?: (line: string) => void
}

let fresh = (providers: readonly string[]) =>
  compose(
    { db: ':memory:', plugins: [...new Set([...PLUGINS, ...providers])] },
    ['graph'],
    undefined,
    { process: false },
  )

// The host's plugins that serve models (`./provider`), as the harness finds
// them (@yaks/harness/providers `configured`).
let answering = async (host: Host): Promise<string[]> => {
  let names = (hosted(host).plugins ?? []).map(used)
  let facets = await subpaths(names.map((n) => [n, 'provider'] as const))
  return names.filter((_, i) => facets[i])
}

// The dataset, fetched once into the cache.
let dataset = async (path: string, log: (line: string) => void) => {
  let held = await fs.stat(path).then(() => true, () => false)
  if (!held) {
    log(`fetching ${DATASET}`)
    let res = await fetch(DATASET)
    if (!res.ok) throw new Error(`${DATASET}: ${res.status}`)
    await fs.mkdir(path.replace(/\/[^/]*$/, ''), { recursive: true })
    await fs.writeFile(path + '.part', new Uint8Array(await res.arrayBuffer()))
    await fs.rename(path + '.part', path)
  }
  return JSON.parse(await fs.readTextFile(path)) as Item[]
}

// The commit this code is at, where it runs in a checkout.
let committed = async () => {
  let ran = await command('git', { args: ['rev-parse', 'HEAD'] }).output()
    .catch(() => undefined)
  return ran?.success ? new TextDecoder().decode(ran.stdout).trim() : undefined
}

// One session on `host`, asked `prompt` under `instructions` with `tools`:
// its transcript, or a failure once it has run past its patience.
let session = async (o: {
  host: Served
  model: Model
  provider: string
  name: string
  effort?: string
  instructions: string
  prompt: string
  tools: ReturnType<typeof graphTools>
  compacts?: Compacts
}) => {
  let compacts = o.compacts ?? 'harness'
  let a = agent({
    h: hosted(o.host),
    model: o.model,
    provider: o.provider,
    name: o.name,
    instructions: o.instructions,
    tools: [
      ...o.tools,
      ...compacts == 'harness' ? [] : sessionTools(o.host.graph)
        .filter((t) => MANAGES.includes(t.name)),
    ],
    ...compacts == 'model' ? { compact: false } : {},
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    // The question is the user's own, asked by the person whose history it
    // is, so a persona that weighs who is asking answers it.
    let s = await a.start(o.prompt, {
      ...o.effort ? { effort: o.effort } : {},
      by: USER,
    })
    await Promise.race([
      a.idle(s),
      new Promise((_, no) => {
        timer = setTimeout(() => no(new Error('timed out')), PATIENCE)
      }),
    ])
    return await a.transcript(s)
  } finally {
    clearTimeout(timer)
    await a.close()
  }
}

// One question, answered in a graph of its own.
let answer = async (
  item: Item,
  o: {
    model: Model
    provider: string
    name: string
    effort?: string
    instructions: string
    providers: readonly string[]
    compacts?: Compacts
  },
): Promise<Answered> => {
  let host = await fresh(o.providers)
  try {
    await host.graph.apply(rows(item), { trusted: true })
    let h = hosted(host)
    let tools = graphTools(h.g, { tools: h.hostTools?.(), reply: h.reply })
      .filter((t) => TOOLS.includes(t.name))
    let began = Date.now()
    let entries = await session({
      ...o,
      host,
      prompt: asked(item),
      tools,
    })
    return answered(item, entries, Date.now() - began)
  } finally {
    await host.close()
  }
}

// Work `todo` `jobs` at a time; stop taking more once `stop` says so.
let pool = async <T>(
  todo: T[],
  jobs: number,
  work: (t: T) => Promise<void>,
  stop: () => boolean = () => false,
) => {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(jobs, todo.length) }, async () => {
      while (next < todo.length && !stop()) await work(todo[next++])
    }),
  )
}

let comp = (b: Bundle | undefined, name: string) => (b?.[name] ?? {}) as Comp

/** What one attempt at the recall case came to: its variant and run, the
 * score and spend beside the paper's runs, and whether every question is in. */
export type Scored = Tally & {
  attempt: Eid
  variant: string
  run: number
  setup: Setup
  /** questions with no graded answer yet; the score is written at none */
  left: number
}

/** Run the recall case of `round`: answer each question its planned
 * attempts have no answer to, judge each answer the judge has not graded,
 * write each attempt's score once all of its questions are graded, and
 * answer the tallies. */
export let recall = async (
  host: Host,
  round: Eid,
  o: Recall = {},
): Promise<Scored[]> => {
  let g = host.graph
  let log = o.log ?? (() => {})
  let jobs = o.jobs ?? 4
  let all = await gather(g, round, true)
  let label = await keyed(g, all)
  let rowsOf = new Map(all.map((b) => [b.entity.eid, b]))
  let at = (b: Bundle, prop: string) =>
    rowsOf.get(String(comp(b, 'writing')[prop]))
  let head = rowsOf.get(round)!
  let owed = all.filter((b) => {
    if (!b.writing || !unreturned(b)) return false
    let bench = comp(at(b, 'case'), 'benchmark')
    let variant = at(b, 'variant')
    return bench.name == NAME && bench.id == null && !!variant &&
      (!o.variant || label(variant) == o.variant)
  })
  if (!owed.length) {
    log(
      `${
        label(head)
      } owes no recall attempt: its file plans the suite's recall case in plan.cases, then yak trial load`,
    )
    return []
  }
  let items = await dataset(
    o.dataset ?? `${fs.homedir()}/.cache/yak/recall/longmemeval_s_cleaned.json`,
    log,
  )
  let commit = await committed()
  let judge = o.judge ?? 'sonnet'
  let judging = o.judging ?? 'claude'
  let judgedBy = identityEid(MODEL, [judge])
  let { lent } = await here(hosted(host), { providers: o.providers })
  // The judge's sessions are written in a graph that lives as long as the run.
  let providers = await answering(host)
  let judges = await fresh(providers)
  try {
    let judged = lent.providers?.[judging]
    if (!judged) throw new Error(`no provider ${judging} is configured`)
    let scored: Scored[] = []
    for (let b of owed) {
      let w = comp(b, 'writing')
      let variant = at(b, 'variant')!, kase = at(b, 'case')!
      let using = comp(variant.using ? variant : head, 'using')
      let [[p], [m]] = await Promise.all([
        g.get([String(using.provider)], ['provider']),
        g.get([String(using.model)], ['model']),
      ])
      let provider = String(comp(p, 'provider').name)
      let name = String(comp(m, 'model').name)
      let model = lent.providers?.[provider]
      if (!model || !m) {
        throw new Error(`no configured model ${provider}/${name}`)
      }
      let setup: Setup = {
        variant: variant.entity.eid,
        model: m.entity.eid,
        tools: TOOLS,
        commit,
        run: Number(w.run ?? 1),
      }
      let picked = sample(
        items,
        Number(comp(kase, 'benchmark').few) || undefined,
      )
      let named = `${label(variant)} #${setup.run}`
      log(`${named}: ${provider}/${name}, ${picked.length} questions`)
      let t = await scoring(g, {
        picked,
        setup,
        log: (s) => log(`${named} ${s}`),
        jobs,
        asking: {
          model,
          provider,
          name,
          effort: using.effort as string | undefined,
          providers,
          instructions: told(
            String(comp(variant, 'variant').body ?? ''),
            String(comp(kase, 'case').body ?? ''),
          ),
          ...comp(variant, 'variant').compacts
            ? { compacts: comp(variant, 'variant').compacts as Compacts }
            : {},
        },
        judging: {
          host: judges,
          model: judged,
          provider: judging,
          name: judge,
        },
        judgedBy,
      })
      if (!t.left) await g.apply([score(b.entity.eid, setup, t.ran, t.grades)])
      log(
        `${named}: ${t.passed}/${t.total} passed${
          t.left ? `, ${t.left} questions still to answer or grade` : ''
        }`,
      )
      let { ran: _ran, grades: _grades, ...kept } = t
      scored.push({
        ...kept,
        attempt: b.entity.eid,
        variant: label(variant),
        run: setup.run,
        setup,
      })
    }
    return scored
  } finally {
    await lent.release?.()
    await judges.close()
  }
}

// One setup over its questions: each answered that has no attempt, each
// attempt graded that the judge has not graded, and the tally of those
// graded with the answers and grades it is read from.
let scoring = async (g: Host['graph'], o: {
  picked: Item[]
  setup: Setup
  log: (line: string) => void
  jobs: number
  asking: Parameters<typeof answer>[1]
  judging: { host: Served; model: Model; provider: string; name: string }
  judgedBy: Eid
}) => {
  let { picked, setup, log } = o
  await g.apply([detail(), ...picked.map(caseOf)])
  let attempts = async () =>
    new Map(
      (await g.get(picked.map((item) => attemptOf(item, setup))))
        .filter((b) => b?.writing).map((b) => [b.entity.eid, b]),
    )
  let grades = async (of: Bundle[]) =>
    new Map(
      (of.length
        ? await g.read(
          line`.grade.attempt=${
            of.map((b) => b.entity.eid)
          } .grade.model=${o.judgedBy}`,
        )
        : []).map((b) => [String((b.grade as Comp).attempt), b]),
    )
  let done = await attempts()
  let todo = picked.filter((item) => !done.has(attemptOf(item, setup)))
  log(`${todo.length} of ${picked.length} questions to answer`)
  let failures = 0
  let ran = 0
  await pool(todo, o.jobs, async (item) => {
    let a = await answer(item, o.asking)
      .catch((error) => ({ error: String(error) }) as Partial<Answered>)
    if (a.error || !a.hypothesis) {
      failures++
      return log(`${item.question_id}: ${a.error ?? 'no answer'}`)
    }
    failures = 0
    await g.apply([writing(item, setup, a as Answered)])
    log(
      `${++ran} ${item.question_id} [${item.question_type}] ` +
        `${a.calls?.length} calls $${a.dollars?.toFixed(3)}`,
    )
  }, () => failures >= 3)
  if (failures >= 3) {
    throw new Error(
      'three questions in a row failed; see the lines above. Run it again to carry on',
    )
  }
  done = await attempts()
  let answers = picked.flatMap((item) => {
    let b = done.get(attemptOf(item, setup))
    return b ? [{ b, a: answerOf(item, b) }] : []
  })
  let verdicts = await grades(answers.map((x) => x.b))
  await pool(
    answers.filter((x) => !verdicts.has(x.b.entity.eid)),
    o.jobs,
    async ({ b, a }) => {
      let said = reply(
        await session({
          ...o.judging,
          instructions: '',
          prompt: judging(a),
          tools: [],
        }).catch(() => []),
      )
      if (!said) return log(`${a.question_id}: the judge did not answer`)
      await g.apply([grade(b.entity.eid, o.judgedBy, said)])
    },
  )
  verdicts = await grades(answers.map((x) => x.b))
  let graded = answers.flatMap(({ a, b }) => {
    let v = verdicts.get(b.entity.eid)?.grade as Comp | undefined
    return v
      ? [{
        question_id: a.question_id,
        verdict: String(v.said),
        passed: !!v.passed,
      }]
      : []
  })
  let said = answers.map((x) => x.a)
  return {
    ...tally(said, graded, paper.runs as Record<string, Published>),
    ran: said,
    grades: graded,
    left: picked.length - graded.length,
  }
}
