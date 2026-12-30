/**
 * Feature recall with real agents (./feature.ts): a native session per ask,
 * given the instructions and tools a door hands a customer's agent. Its
 * calls are really made in a space of its own where the door opens one. At a
 * live server only reads are made: a call that would write is recorded and
 * answered `Done.`, so nothing is built. A sitting ends once every feature
 * its ask needs was reached for, or at its request limit.
 *
 * It asks models and a live server, so nothing here runs in the test suite.
 * @module
 */
import { stateDir, tokenFor } from '@yaks/cli'
import { connect } from '@yaks/mcp-client'
import { derivedEid } from '@yaks/graph/identity'
import { type Model, ModelError, type Request, type Tool } from '@yaks/model'
import { CallError } from '@yaks/tools/errors'
import type { Action } from './behavior.ts'
import { attempt } from './behavior-run.ts'
import {
  answered,
  type Edit,
  edited,
  type Offered,
  type Varied,
} from './edit.ts'
import { type Ask, type Feature, met, pagesRead } from './feature.ts'

// The longest reply a sitting asks for. An agent building an app writes whole
// files in one reply, and a request's deadline is sized by this (./attempt.ts
// `limited`): at 2,000 tokens it was two minutes, which such a reply outlasts.
let OUTPUT = 20_000

/** What a door hands an agent, and its tools really called. */
export type ConnectedDoor = {
  kind?: 'connected'
  instructions: string
  tools: (Tool & { readOnly: boolean })[]
  call: (name: string, args: Record<string, unknown>) => Promise<string>
  close: () => Promise<void>
  /** Opens a space for one sitting, holding what its request speaks of as
   * already there. Its writes are really made. */
  open?: (say: string) => Promise<Pick<ConnectedDoor, 'call' | 'close'>>
}

/** A short hash of a value's JSON. */
export let fingerprint = async (value: unknown): Promise<string> => {
  let digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(value)),
  )
  return [...new Uint8Array(digest).slice(0, 8)]
    .map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** An MCP server as the agent a person connected meets it, signed in as the
 * CLI's saved account `as`. */
export let connected = async (
  url: string,
  as?: string,
): Promise<ConnectedDoor> => {
  let token = await tokenFor(new URL(url).origin, stateDir(), {
    as,
    agent: true,
  })
  return await doorOf(connect({ name: 'door', url }, { token: () => token }))
}

/** A connected MCP server's instructions and tools, as a door. */
export let doorOf = async (
  server: ReturnType<typeof connect>,
): Promise<ConnectedDoor> => {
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
export type Offer = Pick<ConnectedDoor, 'instructions' | 'tools'> & {
  loading: 'upfront' | 'native-search' | 'tool-load'
  shown: string
  guides?: Offered['guides']
  /** where parts were edited: the offer unedited, and the variant this is */
  edited?: { whole: Offer; variant: Varied }
}

/** The eid of the variant an offer is kept as, by its `shown` hash. */
export let variantOf = (shown: string): string =>
  derivedEid(`feature-recall:variant:${shown}`)

// Claude Code's default MCP server instruction limit. The CLI adapter puts
// these instructions in its system prompt, so apply the limit before that.
let CLAUDE_INSTRUCTIONS = 4096

/** Deferral changes what the model sees, not which tools it can discover or
 * call. Edits are made to what the door hands over, before a client's limit on
 * it, and only in what the agent is shown. */
export let offering = async (
  door: Pick<ConnectedDoor, 'instructions' | 'tools'>,
  loading: ToolLoading,
  model: Pick<Model, 'toolSearch'>,
  provider?: string,
  edits: Edit[] = [],
): Promise<Offer> => {
  type Handed = typeof door & Pick<Offered, 'guides'>
  let shape = (door: Handed): Omit<Offer, 'shown' | 'edited'> => ({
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
    ...door.guides ? { guides: door.guides } : {},
  })
  let offer = shape(door)
  let whole: Offer = { ...offer, shown: await fingerprint(offer) }
  if (!edits.length) return whole
  let { handed, variant } = edited<Handed>({
    handed: door,
    from: variantOf(whole.shown),
    say: (d) => JSON.stringify(shape(d)),
  }, edits)
  let other = shape(handed)
  return {
    ...other,
    shown: await fingerprint(other),
    edited: { whole, variant },
  }
}

/** The door's tools as features, each with the asks written for it. */
export let toolFeatures = (
  door: Pick<ConnectedDoor, 'tools'>,
  asks: Record<string, readonly string[]>,
): Feature[] =>
  door.tools.map((t) => ({
    key: `tool:${t.name}`,
    kind: 'tool',
    name: t.name,
    asks: asks[`tool:${t.name}`] ?? [],
    says: t.description + JSON.stringify(t.parameters),
  }))

/** The instructions and model-visible tool offer recorded beside a sitting. */
export type Presentation = {
  instructions: string
  tools: Request['tools']
  context?: string[]
}

export type OperatorDoor = {
  kind: 'operator'
  run: (o: RunOperator) => Promise<{
    opening: Presentation
    steps: Sat['steps']
    actions: Action[]
    reply: string
    requests: number
    /** stopped at its request limit, still at work */
    cut?: boolean
    usage: Record<string, number>
  }>
}

export type Door = ConnectedDoor | OperatorDoor

/** The host lends a fresh Operator conversation, never a hosted turn. */
export type RunOperator = {
  model: Model
  name: string
  say: string
  effort?: string
  chosen: (actions: readonly Action[]) => boolean
  requests: number
  output: number
  signal?: AbortSignal
}

/** The model-visible part of an Operator's opening, with its tool catalogue. */
export let presentation = (req: Request): Presentation => ({
  instructions: req.instructions ?? '',
  tools: req.tools,
  context: [...req.items, ...req.turnContext ?? []].flatMap((i) =>
    i.kind == 'instruction' ? [i.text] : []
  ),
})

/** The tools of an offer, including the names behind tool_load. */
export let offeredNames = (offer: Presentation): string[] => [
  ...new Set([
    ...offer.tools.map((t) => t.name),
    ...(offer.context ?? []).filter((text) =>
      text.includes('Tools you can load with tool_load:')
    ).flatMap((text) => [...text.matchAll(/^- (\w+):/gm)].map((m) => m[1])),
  ]),
]

/** What one sitting came to. */
export type Sat = {
  say: string
  /** the `shown` hash of the instructions, catalogue and loading mode */
  shown: string
  needs: readonly string[]
  reached: string[]
  missed: string[]
  actions: Action[]
  pagesRead: string[]
  reply: string
  requests: number
  /** why the sitting ended before the agent did, short of a feature: such a
   * sitting scores nothing */
  incomplete?: string
  usage: Record<string, number>
  /** Each harness step, including any model-side search within that step. */
  steps: { inline: number; deferred: number; input?: number }[]
}

/** Discovery alone is not a connector action, with or without native search. */
export let choices = (
  actions: readonly Action[],
  door: 'connected' | 'operator' = 'connected',
): Action[] =>
  actions.filter((a) => door == 'operator' || a.name != 'tool_load')

let shortOf = (cut: boolean | undefined, missed: string[]) =>
  cut && missed.length ? { incomplete: 'request limit reached' } : {}

/** One agent's sitting at an ask. A failure that may pass (a spent plan
 * window) is thrown, never scored. */
export let sit = async (o: {
  door: Door
  ask: Ask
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
  offer?: Offer
  keep?: (shown: string, opening: Presentation | Offer) => void
}): Promise<Sat> => {
  let { needs } = o.ask
  if (o.door.kind == 'operator') {
    let { opening, cut, ...result } = await o.door.run({
      ...o,
      say: o.ask.say,
      chosen: (actions) => needs.every((need) => met(need, actions)),
      requests: o.requests ?? 6,
      output: o.output ?? OUTPUT,
    })
    let shown = await fingerprint(opening)
    o.keep?.(shown, opening)
    let got = needs.filter((need) => met(need, result.actions))
    let missed = needs.filter((key) => !got.includes(key))
    return {
      say: o.ask.say,
      shown,
      needs: o.ask.needs,
      ...result,
      pagesRead: pagesRead(result.actions),
      reached: got,
      missed,
      ...shortOf(cut, missed),
    }
  }
  let door = o.door
  let offer = o.offer ?? await offering(door, 'deferred', o.model, o.provider)
  let actions: Action[] = []
  let chosen = () => needs.every((need) => met(need, actions))
  let tools = offer.tools.map(({ readOnly, ...tool }) => ({
    ...tool,
    run: async (args: Action['args']) => {
      actions.push({ name: tool.name, args, ok: true })
      let page = tool.name == 'guide' ? answered(offer, args.page) : undefined
      if (page != null) return page
      if (own) return await own.call(tool.name, args)
      return !readOnly ? 'Done.' : await door.call(tool.name, args)
    },
  }))
  let own = await door.open?.(o.ask.say)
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
    instructions: offer.instructions,
    prompt: o.ask.say,
    spec: {
      tools: [],
      require: [],
      // The ask is the account's person's own, not an unknown sender's.
      by: o.by ?? 'Dana',
      requests: o.requests ?? 6,
      // Room for the door's whole tool list, so the harness writes no
      // summary over a sitting of a few requests.
      window: o.window ?? 200_000,
      output: o.output ?? OUTPUT,
    },
    more: tools,
    model,
    provider: o.provider,
    name: o.name,
    effort: o.effort,
    signal: o.signal,
  }).finally(() => own?.close())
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
  let got = needs.filter((need) => met(need, choices(made)))
  let missed = needs.filter((key) => !got.includes(key))
  o.keep?.(offer.shown, offer)
  return {
    say: o.ask.say,
    shown: offer.shown,
    needs: o.ask.needs,
    reached: got,
    missed,
    ...shortOf(said.cut, missed),
    actions: made,
    pagesRead: pagesRead(made),
    reply: said.reply,
    requests: said.trace?.requests ?? 0,
    usage: (said.usage ?? {}) as Record<string, number>,
    steps,
  }
}
