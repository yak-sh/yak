/**
 * Feature recall with real agents (./feature.ts): a native session per ask,
 * given the instructions and tools a door hands a customer's agent. Its
 * read-only calls are really made; a call that would write is recorded and
 * answered `Done.`, so nothing is built. A sitting ends once every feature
 * its ask needs was reached for, or at its request limit.
 *
 * It asks models and a live server, so nothing here runs in the test suite.
 * @module
 */
import { stateDir, tokenFor } from '@yaks/cli'
import { connect } from '@yaks/mcp-client'
import { type Model, ModelError, type Tool } from '@yaks/model'
import { CallError } from '@yaks/tools/errors'
import type { Action } from './behavior.ts'
import { attempt } from './behavior-run.ts'
import { type Ask, type Feature, reached } from './feature.ts'

/** What a door hands an agent, and its tools really called. */
export type Door = {
  instructions: string
  tools: (Tool & { readOnly: boolean })[]
  call: (name: string, args: Record<string, unknown>) => Promise<string>
  close: () => Promise<void>
}

/** An MCP server as the agent a person connected meets it, signed in as the
 * CLI's saved account `as`. */
export let connected = async (url: string, as?: string): Promise<Door> => {
  let token = await tokenFor(new URL(url).origin, stateDir(), {
    as,
    agent: true,
  })
  let server = connect({ name: 'door', url }, { token: () => token })
  let [instructions, listed] = await Promise.all([
    server.instructions(),
    server.list(),
  ])
  return {
    instructions: instructions ?? '',
    tools: listed.map((t) => ({
      name: t.name,
      description: t.description ?? t.name,
      parameters: t.inputSchema as Record<string, unknown>,
      readOnly: !!t.annotations?.readOnlyHint,
    })),
    call: async (name, args) => {
      let reply = await server.call(name, args)
      let text = ((reply.content ?? []) as Record<string, unknown>[])
        .flatMap((b) => b.type == 'text' ? [String(b.text ?? '')] : [])
        .join('\n')
      if (reply.isError) throw new CallError('remote', text)
      return text
    },
    close: () => server.close(),
  }
}

/** On-demand discovery or the control that sends every tool upfront. */
export type ToolLoading = 'upfront' | 'deferred'

/** The connector catalogue, instructions and discovery mode used in a sitting. */
export type Offer = Pick<Door, 'instructions' | 'tools'> & {
  loading: 'upfront' | 'native-search' | 'tool-load'
  shown: string
}

// Claude Code's default MCP server instruction limit. The CLI adapter puts
// these instructions in its system prompt, so apply the limit before that.
let CLAUDE_INSTRUCTIONS = 4096

/** Deferral changes what the model sees, not which tools it can discover or call. */
export let offering = async (
  door: Pick<Door, 'instructions' | 'tools'>,
  loading: ToolLoading,
  model: Pick<Model, 'toolSearch'>,
  provider?: string,
): Promise<Offer> => {
  let offer: Omit<Offer, 'shown'> = {
    loading: loading == 'upfront'
      ? 'upfront'
      : model.toolSearch
      ? 'native-search'
      : 'tool-load',
    instructions: loading == 'deferred' && provider == 'claude'
      ? [...door.instructions].slice(0, CLAUDE_INSTRUCTIONS).join('')
      : door.instructions,
    tools: door.tools.map((tool) => ({
      ...tool,
      deferred: loading == 'deferred',
    })),
  }
  let digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(offer)),
  )
  let shown = [...new Uint8Array(digest).slice(0, 8)]
    .map((b) => b.toString(16).padStart(2, '0')).join('')
  return { ...offer, shown }
}

/** The door's tools as features, each with the asks written for it. */
export let toolFeatures = (
  door: Pick<Door, 'tools'>,
  asks: Record<string, readonly string[]>,
): Feature[] =>
  door.tools.map((t) => ({
    key: `tool:${t.name}`,
    kind: 'tool',
    name: t.name,
    asks: asks[`tool:${t.name}`] ?? [],
    says: t.description + JSON.stringify(t.parameters),
  }))

/** What one sitting came to. */
export type Sat = {
  say: string
  /** the `shown` hash of the instructions, catalogue and loading mode */
  shown: string
  needs: readonly string[]
  reached: string[]
  missed: string[]
  actions: Action[]
  reply: string
  requests: number
  usage: Record<string, number>
  /** Each harness step, including any model-side search within that step. */
  steps: { inline: number; deferred: number; input?: number }[]
}

/** Discovery alone is not a connector action, with or without native search. */
export let choices = (actions: Action[]): Action[] =>
  actions.filter((a) => a.name != 'tool_load')

/** One agent's sitting at an ask. A failure that may pass (a spent plan
 * window) is thrown, never scored. */
export let sit = async (o: {
  door: Door
  offer: Offer
  ask: Ask
  features: readonly Feature[]
  model: Model
  provider: string
  name: string
  effort?: string
  /** the person asking, by name */
  by?: string
  requests?: number
  window?: number
  output?: number
  signal?: AbortSignal
}): Promise<Sat> => {
  let needs = o.features.filter((f) => o.ask.needs.includes(f.key))
  let actions: Action[] = []
  let chosen = () => needs.every((f) => reached(f, actions))
  let tools = o.offer.tools.map(({ readOnly, ...tool }) => ({
    ...tool,
    run: async (args: Action['args']) => {
      actions.push({ name: tool.name, args, ok: true })
      return chosen() || !readOnly
        ? 'Done.'
        : await o.door.call(tool.name, args)
    },
  }))
  let steps: Sat['steps'] = []
  let failed: { error: unknown } | undefined
  let ask: Model = async (req) => {
    if (chosen()) throw new ModelError('behavior_limit', 'chosen')
    let reply = await o.model({ ...req, web: false }).catch((error) => {
      failed = { error }
      throw error
    })
    let deferred = req.tools.filter((tool) => tool.deferred).length
    steps.push({
      inline: req.tools.length - deferred,
      deferred,
      input: reply.usage?.input_tokens,
    })
    return reply
  }
  let model: Model = Object.assign(ask, { toolSearch: o.model.toolSearch })
  let said = await attempt({
    instructions: o.offer.instructions,
    prompt: o.ask.say,
    spec: {
      tools: [],
      require: [],
      // The ask is the account's person's own, not an unknown sender's.
      by: o.by ?? 'Sam',
      requests: o.requests ?? 6,
      // Room for the door's whole tool list, so the harness writes no
      // summary over a sitting of a few requests.
      window: o.window ?? 200_000,
      output: o.output ?? 2000,
    },
    more: tools,
    model,
    provider: o.provider,
    name: o.name,
    effort: o.effort,
    signal: o.signal,
  })
  if (failed) throw failed.error
  if (!steps.length) {
    throw new Error(
      `No model reply for ${o.provider}/${o.name}: ${
        said.trace?.incomplete ?? 'no completed step'
      }`,
    )
  }
  // The transcript's calls include those refused before a tool ran (arguments
  // its schema does not take), which still show what the agent chose.
  let made = said.trace?.actions.length ? said.trace.actions : actions
  let got = needs.filter((f) => reached(f, choices(made))).map((f) => f.key)
  return {
    say: o.ask.say,
    shown: o.offer.shown,
    needs: o.ask.needs,
    reached: got,
    missed: o.ask.needs.filter((key) => !got.includes(key)),
    actions: made,
    reply: said.reply,
    requests: said.trace?.requests ?? 0,
    usage: (said.usage ?? {}) as Record<string, number>,
    steps,
  }
}
