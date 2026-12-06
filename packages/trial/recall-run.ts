// Running the recall score (./recall.ts). Each question gets a fresh graph in
// memory holding its history as transcripts, and a native session on it
// offered only our read tools; a judge session then grades each answer with
// the benchmark's own prompt. Models are asked through the providers a graph
// composed with @yaks/claude serves: the signed-in `claude -p`, so a run
// spends the Claude subscription and never an API key.
//
// A run is recorded as @yaks/trial rows in the graph it is given: the round,
// a case per question, a `writing` per attempt naming its variant, model,
// tools and commit, and a `grade` per verdict. Their eids are derived from
// what they are, so running it again asks only what has no row yet, and a
// run cut short carries on.
import { compose, type Served } from '@yaks/cli/host'
import * as fs from '@yaks/file/io'
import type { Bundle, Comp, Graph } from '@yaks/graph'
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
  grade,
  INSTRUCTIONS,
  type Item,
  judging,
  type Published,
  reply,
  ROUND,
  rows,
  sample,
  type Setup,
  standing,
  type Tally,
  tally,
  TOOLS,
  variantOf,
  writing,
} from './recall.ts'
import paper from './recall-paper.json' with { type: 'json' }

/** Where LongMemEval-S is published (https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned). */
export let DATASET: string =
  'https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/resolve/main/longmemeval_s_cleaned.json'

/** What a graph a question is answered in is made of: transcripts and their
 * runner, the read tools (@yaks/memory's beside the graph's own), and the
 * provider that answers. */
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
  '@yaks/claude',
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
  provider?: string
  model?: string
  effort?: string
  /** the model that judges, on the same provider */
  judge?: string
  /** the first this many questions of each type, instead of all 500 */
  few?: number
  offset?: number
  limit?: number
  /** sessions at once */
  jobs?: number
  /** which repeat of the same setup (default 1) */
  run?: number
  log?: (line: string) => void
}

let fresh = () =>
  compose({ db: ':memory:', plugins: PLUGINS }, ['graph'], undefined, {
    process: false,
  })

// The dataset, fetched once into the cache.
let items = async (path: string, log: (line: string) => void) => {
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
let commit = async () => {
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
}) => {
  let a = agent({
    h: hosted(o.host),
    model: o.model,
    provider: o.provider,
    name: o.name,
    instructions: o.instructions,
    tools: o.tools,
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    let s = await a.start(o.prompt, o.effort ? { effort: o.effort } : {})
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
  o: { model: Model; provider: string; name: string; effort?: string },
): Promise<Answered> => {
  let host = await fresh()
  try {
    await host.graph.apply(rows(item), { trusted: true })
    let h = hosted(host)
    let tools = graphTools(h.g, { tools: h.hostTools?.(), reply: h.reply })
      .filter((t) => TOOLS.includes(t.name))
    let began = Date.now()
    let entries = await session({
      ...o,
      host,
      instructions: INSTRUCTIONS,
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

/** Run the recall score into `g`: answer each question this setup has no
 * attempt at, judge each attempt the judge has not graded, and answer the
 * tally. */
export let recall = async (
  g: Graph,
  o: Recall = {},
): Promise<Tally & { round: string; setup: Setup; judge: string }> => {
  let log = o.log ?? (() => {})
  let provider = o.provider ?? 'claude'
  let name = o.model ?? 'opus'
  let judge = o.judge ?? 'sonnet'
  let jobs = o.jobs ?? 4
  let all = await items(
    o.dataset ?? `${fs.homedir()}/.cache/yak/recall/longmemeval_s_cleaned.json`,
    log,
  )
  let picked = sample(all, o.few).slice(o.offset ?? 0)
    .slice(0, o.limit ?? Infinity)
  let setup: Setup = {
    variant: variantOf(),
    model: identityEid(MODEL, [name]),
    tools: TOOLS,
    commit: await commit(),
    run: o.run ?? 1,
  }
  let judgedBy = identityEid(MODEL, [judge])
  await g.apply([...standing(), ...picked.map(caseOf)])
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
          } .grade.model=${judgedBy}`,
        )
        : []).map((b) => [String((b.grade as Comp).attempt), b]),
    )
  // The providers come from a graph that lives as long as the run; the
  // judge's sessions are written in it.
  let judges = await fresh()
  let { lent } = await here(hosted(judges))
  try {
    let model = lent.providers?.[provider]
    if (!model) throw new Error(`no provider ${provider} is configured`)
    let done = await attempts()
    let todo = picked.filter((item) => !done.has(attemptOf(item, setup)))
    log(`${todo.length} of ${picked.length} questions to answer`)
    let failures = 0
    let ran = 0
    await pool(todo, jobs, async (item) => {
      let a = await answer(item, {
        model,
        provider,
        name,
        effort: o.effort ?? 'high',
      }).catch((error) => ({ error: String(error) }) as Partial<Answered>)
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
      jobs,
      async ({ b, a }) => {
        let said = reply(
          await session({
            host: judges,
            model,
            provider,
            name: judge,
            instructions: '',
            prompt: judging(a),
            tools: [],
          }).catch(() => []),
        )
        if (!said) return log(`${a.question_id}: the judge did not answer`)
        await g.apply([grade(b.entity.eid, judgedBy, said)])
      },
    )
    verdicts = await grades(answers.map((x) => x.b))
    return {
      round: ROUND,
      setup,
      judge,
      ...tally(
        answers.map((x) => x.a),
        answers.flatMap(({ a, b }) => {
          let v = verdicts.get(b.entity.eid)?.grade as Comp | undefined
          return v
            ? [{
              question_id: a.question_id,
              verdict: String(v.said),
              passed: !!v.passed,
            }]
            : []
        }),
        paper.runs as Record<string, Published>,
      ),
    }
  } finally {
    await lent.release?.()
    await judges.close()
  }
}
