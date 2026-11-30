// The object a call that outlasts its caller runs in (outlast.ts, index.ts
// `Outlast`): one per caller, tool and target. It runs the tool as the door
// would, as the person and through the credential the door verified, with
// the directory opened afresh as mcp.ts opens it.
import { CallError } from '@yaks/tools/errors'
import { graph, mint } from '@yaks/graph'
import { storage } from '@yaks/durable-object/store'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab, pick } from '@yaks/vocab/runtime'
import { Durable, type State } from '@yaks/durable-object/object'
import type { Clock } from '@yaks/fp'
import { running } from './agent.ts'
import { caught, toolTags } from './defects.ts'
import { copyOf } from './directory-copy.ts'
import * as dirPart from './directory.ts'
import { directory } from './directory.ts'
import { bound, type Env } from './env.ts'
import { narrowed } from './grants.ts'
import {
  type Attempt,
  type Ended,
  type Heard,
  outlasting,
  type Receipt,
  receipting,
  runResults,
} from '@yaks/tools/outlast'
import { clock } from './timing.ts'
import type { Asked, ScriptRun } from './outlast.ts'
import { PUBLISHED } from './published.ts'
import type { Ctx } from './tool.ts'
import { TOOLS } from './tools.ts'

let ran = async (
  env: Env,
  asked: Asked,
  doing: (step: string) => void,
  script?: ScriptRun,
): Promise<Ended> => {
  let named = (tool: { name: string }) => tool.name == asked.tool
  let t = TOOLS.find(named) ?? PUBLISHED.find(named)
  if (!t && asked.tool != 'code_mode') {
    return { refused: { code: 'missing', text: `no tool ${asked.tool}` } }
  }
  let { space, spaceEid } = asked.who ?? {}
  let reopen = () => {
    let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env), {
      copy: copyOf(env),
      time: env.CLOCK,
    })
    return space || spaceEid ? narrowed(dir, space ?? undefined, spaceEid) : dir
  }
  let c = clock()
  let ctx: Ctx = {
    env,
    dir: reopen(),
    reopen,
    person: asked.person,
    doing,
    clock: c,
    ...asked.who ? { who: asked.who } : {},
  }
  try {
    let said = await c.counting(async () => {
      if (t) return await running(ctx, t)(asked.args, asked.call)
      let { scripted } = await import('./agent-code.ts')
      return await scripted(ctx, {
        entity: { eid: asked.call ?? mint() },
        call: { args: asked.args },
        $actor: {
          by: asked.person,
          ...asked.who?.instrument ? { via: asked.who.instrument } : {},
        },
      }, script)
    })
    return { said, timing: c.header('tool_') }
  } catch (e) {
    if (e instanceof CallError) {
      return {
        refused: {
          code: e.code,
          text: e.message,
          ...e.detail ? { summary: e.summary } : {},
        },
        timing: c.header('tool_'),
      }
    }
    caught(e, toolTags(asked.tool, asked.args))
    return {
      timing: c.header('tool_'),
      refused: {
        code: 'unavailable',
        text: `${asked.tool} failed on our side, and we have been told: ${
          e instanceof Error ? e.message : String(e)
        }`,
      },
    }
  }
}

let vocab = loadVocab([
  pick(toolsDoc, ['result']),
  pick(provenanceDoc, ['updated']),
])

/** The invocation host keeps issued handles in a private graph. */
export class Outlast extends Durable {
  #once: ReturnType<typeof outlasting>
  #receipts: ReturnType<typeof receipting>
  #env: Env
  constructor(ctx: State, env: Env, time: Clock | undefined = env.CLOCK) {
    super(ctx, {
      report: (e, entry) => caught(e, { request: `outlast ${entry}` }),
      open: () =>
        Promise.resolve({ works: { results: () => results.sweep() } }),
      alarm: { now: time?.now },
    })
    let store = storage(ctx.storage, vocab)
    let g = graph({ storage: store, vocab, provenance: false, clock: time })
    let results = runResults(g, (at) => this.clock.arm(at), time)
    this.#once = outlasting(this.keys, results, {
      ...time,
      report: (e) => caught(e, { request: 'keep tool result' }),
    })
    this.#receipts = receipting(
      runResults<Receipt>(g, (at) => this.clock.arm(at), time),
      (e) => caught(e, { request: 'keep outlast receipt' }),
      time?.now,
    )
    this.#env = env
  }

  invoke(object: string, key: string, asked: Asked): Promise<Heard> {
    return this.enter(
      'invoke',
      () =>
        this.#receipts.ask(
          key,
          (attempt) => this.#invoke(object, asked, attempt),
        ),
    )
  }

  effect(attempt: string): Promise<void> {
    return this.enter('effect', () => this.#receipts.effect(attempt))
  }

  async #invoke(object: string, asked: Asked, { before, within }: Attempt) {
    if (asked.tool == 'code_mode') {
      return this.#once(
        (doing) =>
          within((attempt) =>
            ran(this.#env, asked, doing, {
              attempt: { object, id: attempt },
              before,
            })
          ),
        asked.patience,
      )
    }
    // Identical arguments can join an older run. Reserve this request
    // before joining, so a lost reply cannot turn it into a fresh action.
    await before()
    return this.#once((doing) => ran(this.#env, asked, doing), asked.patience)
  }

  call(asked: Asked): Promise<Heard> {
    return this.enter(
      'call',
      () =>
        asked.pickup
          ? this.#once.read(asked.pickup, asked.patience, asked.run)
          : this.#once((doing) => ran(this.#env, asked, doing), asked.patience),
    )
  }
}
