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
  /** a hash of the exact instructions and tool list the agent is given */
  shown: string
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
  let digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify([instructions ?? '', listed])),
  )
  let shown = [...new Uint8Array(digest).slice(0, 8)]
    .map((b) => b.toString(16).padStart(2, '0')).join('')
  return {
    instructions: instructions ?? '',
    shown,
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
  /** the door's `shown`: the text this sitting's agent was given */
  shown: string
  needs: readonly string[]
  reached: string[]
  missed: string[]
  actions: Action[]
  reply: string
  requests: number
  usage: Record<string, number>
}

/** One agent's sitting at an ask. A failure that may pass (a spent plan
 * window) is thrown, never scored. */
export let sit = async (o: {
  door: Door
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
  let tools = o.door.tools.map(({ readOnly, ...tool }) => ({
    ...tool,
    run: async (args: Action['args']) => {
      actions.push({ name: tool.name, args, ok: true })
      return chosen() || !readOnly
        ? 'Done.'
        : await o.door.call(tool.name, args)
    },
  }))
  let model: Model = async (req) => {
    if (chosen()) throw new ModelError('behavior_limit', 'chosen')
    return await o.model(req)
  }
  let said = await attempt({
    instructions: o.door.instructions,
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
  // The transcript's calls include those refused before a tool ran (arguments
  // its schema does not take), which still show what the agent chose.
  let made = said.trace?.actions.length ? said.trace.actions : actions
  let got = needs.filter((f) => reached(f, made)).map((f) => f.key)
  return {
    say: o.ask.say,
    shown: o.door.shown,
    needs: o.ask.needs,
    reached: got,
    missed: o.ask.needs.filter((key) => !got.includes(key)),
    actions: made,
    reply: said.reply,
    requests: said.trace?.requests ?? 0,
    usage: (said.usage ?? {}) as Record<string, number>,
  }
}
