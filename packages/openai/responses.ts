import {
  anySignal,
  type Hold,
  parseUrl,
  type Scope,
  sharing,
  sleep,
} from '@yaks/fp'
import { listing } from './list.ts'
import { described } from './info.ts'
import { reads } from './reads.ts'
import { generatedImages, type Images } from './images.ts'
import { dataUrl } from './media.ts'
// Provider-neutral model items in and out; transport.ts alone owns the HTTP
// calls to the Responses API.
import {
  acknowledged,
  began,
  cacheExpiry,
  type Item,
  type Listed,
  type Mark,
  type MediaReceipt,
  type MediaReceipts,
  type Model,
  ModelError,
  observePrefix,
  receivedMedia,
  recoveredMedia,
  type Reply,
  type Request,
  submitted,
  type ToolCall,
  UNANCHORED,
  type Usage,
  type WebRead,
  withheld,
} from '@yaks/model'
import type { Credential } from './credential.ts'
import { openaiDoc, responseAnchor } from './vocab.ts'
import { marking } from './mark.ts'
import { planLimits } from './limits.ts'
import {
  request,
  ResponseError,
  type ResponseOptions,
  type ResponseRequest,
  type RunOptions,
  transport,
  type TransportCredential,
} from './transport.ts'

export { openaiDoc }

export let OPENAI_COMP = 'openai'

/** How the model is reached. */
export type Options = Omit<ResponseOptions, 'credentials'> & RunOptions & {
  credential: () => Credential | Promise<Credential>
  /** The endpoint supports input token counts even for stateless calls. */
  count?: boolean
  /** Provider component used for acknowledgements, marks and private receipts. */
  provider?: string
  /** Retry a rejected credential once with a fresh bearer. */
  refresh?: (stale: TransportCredential) => Credential | Promise<Credential>
  /** Configure native image storage and offer the tool on every ask. */
  images?: Images
  /** Private provider results retained before artifact conversion or delivery. */
  receipts?: MediaReceipts
  /** Offer provider-hosted web search, page opening, and find-in-page. */
  web?: boolean
  /** Let an acknowledged generation finish after its stream disconnects. */
  background?: boolean
  /** The account whose ChatGPT plan the Codex backend's limit readings are
   * of (@yaks/model `accountEid`). */
  account?: string
  /** who may share a read under way (@yaks/model `Lent.scope`) */
  scope?: Scope
  /** keeps a cancel sent after its request alive (@yaks/model `Lent.hold`) */
  hold?: Hold
  /** How long the endpoint keeps a cached prefix, in seconds: each reply's
   * mark records the request's start plus this as its `cache_expires_at`.
   * Unknown where absent. */
  retention?: number | 'openai-default'
}

type Frame = Record<string, unknown>

let record = (value: unknown): value is Frame =>
  value != null && typeof value == 'object' && !Array.isArray(value)

let str = (value: unknown, fallback = '') =>
  typeof value == 'string' ? value : fallback

// The neutral items in the API's four shapes.
let shape: Record<Item['kind'], (item: Item) => Frame> = {
  image: (i) => {
    let image = i as Extract<Item, { kind: 'image' }>
    return {
      role: 'user',
      content: [
        { type: 'input_text', text: image.label },
        { type: 'input_image', image_url: dataUrl(image) },
      ],
    }
  },
  document: (i) => {
    let doc = i as Extract<Item, { kind: 'document' }>
    return {
      role: 'user',
      content: [
        { type: 'input_text', text: doc.label },
        {
          type: 'input_file',
          filename: doc.filename ?? doc.label,
          file_data: dataUrl(doc),
        },
      ],
    }
  },
  instruction: (i) => ({
    role: 'developer',
    content: [{ type: 'input_text', text: (i as { text: string }).text }],
  }),
  user: (i) => ({
    role: 'user',
    content: [{ type: 'input_text', text: (i as { text: string }).text }],
  }),
  assistant: (i) => ({
    type: 'message',
    role: 'assistant',
    content: [{ type: 'output_text', text: (i as { text: string }).text }],
  }),
  call: (i) => {
    let c = i as { id: string; name: string; args: string }
    return {
      type: 'function_call',
      call_id: c.id,
      name: c.name,
      arguments: c.args,
    }
  },
  result: (i) => {
    let r = i as { id: string; output: string }
    return { type: 'function_call_output', call_id: r.id, output: r.output }
  },
}

/** A request's items as Responses input items. */
export let input = (items: Item[]): unknown[] =>
  items.map((i) => shape[i.kind](i))

// The provider accepts multiple consecutive parts of the same role as one
// message. Keep each part and its order, without paying to rebuild a message
// for every adjacent note, attachment, or assistant text block on replay.
let coalesced = (items: Item[]): Frame[] => {
  let messages: Frame[] = []
  for (let item of items) {
    let frame = shape[item.kind](item)
    let last = messages.at(-1)
    if (
      last && typeof frame.role == 'string' && last.role === frame.role &&
      Array.isArray(last.content) && Array.isArray(frame.content)
    ) {
      last.content.push(...frame.content)
    } else {
      messages.push(frame)
    }
  }
  return messages
}

// Object insertion order from a graph or MCP server is not schema meaning.
// Arrays keep their order (tuple schemas and alternatives may depend on it).
let canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : record(value)
    ? Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, canonical(value[key])]),
    )
    : value

let toolOrder = (a: Frame, b: Frame): number => {
  let x = String(a.type) + ':' + String(a.name ?? '')
  let y = String(b.type) + ':' + String(b.name ?? '')
  return x < y ? -1 : x > y ? 1 : 0
}

// Hosted web search, held to `sites` where a request names them (@yaks/model
// `Request.sites`): it then reads only those domains.
let searching = (sites?: string[]) =>
  sites ? { type: 'web_search', filters: { allowed_domains: sites } } : {
    type: 'web_search',
  }

// The models that reason, by name: the o-series, GPT-5 and after, and
// Codex. The API's list says nothing of it, and refuses a `reasoning`
// setting to a model that doesn't.
let REASONS = /^(?:o\d|gpt-(?:[5-9]|\d{2,})|codex)/

/** Whether `model` reasons, so a request asks what it thought: a summary of
 * its reasoning, which a person reads beside the reply (@yaks/model
 * `Reply.thought`). */
export let reasons = (model: string): boolean => REASONS.test(model)

// Models with explicit Responses API cache breakpoints.
let explicitCache = (model: string): boolean =>
  /^gpt-(?:5\.[6-9]|[6-9])(?:[.-]|$)/.test(model)

// A request with a cache prefix sends its instructions as the conversation's
// first items, the shared part ending at a breakpoint, and the tools only
// some requests have (`scoped`) after them, so every conversation of an
// application reads one cached prefix. An anchored request continues a
// conversation the API holds, instructions and declared tools included: it
// sends only what followed, declaring the scoped tools the anchor's request
// was not sent (`Request.held`). The caller anchors only while the
// instructions are unchanged.
let prompt = (req: Request, scoped: Frame[]) => {
  let prefix = req.cachePrefix
  let history = [...req.items, ...req.turnContext ?? []]
  let explicit = explicitCache(req.model)
  let cache = explicit
    ? { prompt_cache_options: { mode: 'implicit', ttl: '30m' } }
    : {}
  if (prefix && req.instructions && req.anchor) {
    let held = new Set(req.held)
    let added = scoped.filter((t) => !held.has(String(t.name)))
    return {
      input: [
        ...added.length ? [declaring(added)] : [],
        ...coalesced(history),
      ],
      ...cache,
    }
  }
  if (!prefix || !req.instructions) {
    return {
      ...req.instructions ? { instructions: req.instructions } : {},
      input: input(history),
    }
  }
  let shared = req.instructions.slice(0, prefix.length)
  let local = req.instructions.slice(prefix.length)
  return {
    input: [
      {
        role: 'developer',
        content: [{
          type: 'input_text',
          text: shared,
          ...explicit
            ? {
              prompt_cache_breakpoint: {
                mode: 'explicit',
                ...prefix.retention >= 43_200 ? { ttl: '12h' } : {},
              },
            }
            : {},
        }],
      },
      ...local ? input([{ kind: 'instruction', text: local }]) : [],
      ...scoped.length ? [declaring(scoped)] : [],
      ...coalesced(history),
    ],
    ...cache,
  }
}

// Tools declared in the conversation, after the cached prefix rather than in
// the request's own list ahead of it.
let declaring = (tools: Frame[]) => ({
  type: 'additional_tools',
  role: 'developer',
  tools,
})

/** The whole request body. */
export let body = (
  req: Request,
  store = false,
  images?: Images,
  web = false,
): ResponseRequest => {
  let tools = [
    ...req.tools.map((t) => ({ type: 'function', strict: false, ...t })),
    ...images && !withheld(req.withholds, ['image'])
      ? [{ ...images.tool, type: 'image_generation' }]
      : [],
    ...web && req.web !== false ? [searching(req.sites)] : [],
  ].sort(toolOrder)
  let inline = req.cachePrefix?.tools && req.instructions &&
    /^gpt-6(?:[.-]|$)/.test(req.model) && !req.sites
  let shared = new Set(req.cachePrefix?.tools)
  let scoped = (t: Frame) =>
    inline && t.type == 'function' && !shared.has(String(t.name))
  return request({
    model: req.model,
    ...prompt(req, tools.filter(scoped).map((t) => canonical(t) as Frame)),
    tools: tools.filter((t) => !scoped(t)).map(canonical),
    ...req.cachePrefix || req.conversation
      ? { prompt_cache_key: req.cachePrefix?.key ?? req.conversation }
      : {},
    ...req.effort || reasons(req.model)
      ? {
        reasoning: {
          ...req.effort ? { effort: req.effort } : {},
          summary: 'auto',
        },
      }
      : {},
    ...req.tokens ? { max_output_tokens: req.tokens } : {},
    ...req.serviceTier ? { service_tier: req.serviceTier } : {},
    ...req.anchor ? { previous_response_id: req.anchor } : {},
  }, store)
}

/** Keep provider citations as clickable Markdown in the stored final text:
 * each page cited that the text does not link yet, once, by its title or else
 * its host. */
let citedText = (part: Frame): string => {
  let text = str(part.text ?? part.refusal)
  let annotations = Array.isArray(part.annotations) ? part.annotations : []
  let links = annotations.filter((a): a is Frame =>
    record(a) && a.type == 'url_citation' && typeof a.url == 'string'
  )
  for (let a of links) {
    let url = parseUrl(String(a.url))
    if (url?.protocol != 'https:' && url?.protocol != 'http:') continue
    // The model often links its source inline itself, where the citation's
    // offsets point; then the text has it already.
    if (text.includes(String(a.url)) || text.includes(url.href)) continue
    let title = str(a.title).replace(/[\[\]\\\r\n]/g, ' ').trim() ||
      url.hostname
    text += ` [${title}](<${url.href.replaceAll('>', '%3E')}>)`
  }
  return text
}

/** What a reply's reasoning items summarized, a paragraph a part, or
 * nothing where it summarized none. */
export let thought = (done: Frame[]): string | undefined =>
  done.filter((item) => item.type == 'reasoning').flatMap((item) =>
    Array.isArray(item.summary) ? item.summary : []
  ).map((part) => record(part) ? str(part.text).trim() : '').filter(Boolean)
    .join('\n\n') || undefined

/** Completed output items as neutral items; reasoning ({@link thought}) and
 * anything else the API adds are not part of the conversation and are
 * dropped. */
let toolCall = (item: Frame): ToolCall => ({
  kind: 'call',
  id: str(item.call_id),
  name: str(item.name),
  args: str(item.arguments, '{}'),
})

export let items = (done: Frame[]): Item[] => {
  let out: Item[] = []
  for (let item of done) {
    if (item.type == 'message') {
      let parts = Array.isArray(item.content) ? item.content : []
      let text = parts.map((p: unknown) => record(p) ? citedText(p) : '')
        .join('')
      out.push({
        kind: 'assistant',
        text,
        ...item.id ? { id: str(item.id) } : {},
      })
    } else if (item.type == 'function_call') {
      out.push(toolCall(item))
    }
  }
  return out
}

/**
 * A {@link Model} over the Responses API.
 *
 * ```ts
 * import { responses } from '@yaks/openai'
 *
 * let model = responses({
 *   credential: () => ({ token: 'key', base: 'https://api.openai.com/v1' }),
 * })
 * ```
 *
 * A refusal the API named (a 4xx, a failed response), a missing credential, and
 * a connection that was never established are all {@link ModelError}s; the
 * server records those as errors and carries on. Anything else thrown is a bug.
 *
 * The model writes `openai{response_id}` on every reply it returns, and returns
 * that id as an anchor only when `store` is on: the Codex backend stores
 * nothing, so through it a caller replays the conversation and the id is only a
 * record, not something to continue from.
 */
export let responses = (opts: Options): Model => {
  let list = async () =>
    listing(await opts.credential(), opts.fetch, opts.refresh, opts.headers, {
      observe: opts.observe,
      service: opts.provider,
    })
  let known = new Map<string, Listed | undefined>()
  let info = (name: string) =>
    sharing(known, name, async () => {
      let model = (await list()).find((m) => m.name == name)
      return model ? described(model, opts.fetch, opts) : undefined
    }, { scope: opts.scope })
  let client = transport({
    ...opts,
    service: opts.provider,
    shape: (request) => request,
    credentials: { get: opts.credential, refresh: opts.refresh },
  })
  return Object.assign(ask(opts, client), {
    reads,
    ...opts.socket?.length ? { warm: client.warm } : {},
    lateResults: true as const,
    converts: true as const,
    list,
    info,
    ...(opts.count ?? opts.store)
      ? { count: (req: Request) => client.count(wired(opts, req), req.signal) }
      : {},
    vocab: openaiDoc,
    mark: marking(opts.provider ?? OPENAI_COMP, opts.retention),
    anchor: (comps: Record<string, unknown>) =>
      opts.store
        ? responseAnchor(comps, opts.provider ?? OPENAI_COMP)
        : undefined,
    recover: (call: string) =>
      recoveredMedia(
        call,
        opts.receipts,
        (receipt) => delivered(receipt, opts),
      ),
    ...opts.background ? { retrieve: retrieving(opts, client) } : {},
  })
}

let cancelling = (
  opts: Options,
  client: ReturnType<typeof transport>,
  id: string,
) => opts.hold ? opts.hold(client.cancel(id)) : client.cancel(id)

let retrieving =
  (opts: Options, client: ReturnType<typeof transport>) =>
  async (mark: Mark, signal?: AbortSignal): Promise<Reply | undefined> => {
    let id = str(mark[opts.provider ?? OPENAI_COMP]?.response_id)
    if (!id) return
    try {
      while (true) {
        let response = await client.get(id, signal)
        if (!response) return
        if (response.id != id || typeof response.model != 'string') {
          throw new ModelError(
            'response_receipt',
            'Invalid background response',
          )
        }
        if (response.status == 'queued' || response.status == 'in_progress') {
          await sleep(2000, signal, opts.clock)
          continue
        }
        let cut = response.status == 'incomplete' &&
          record(response.incomplete_details) &&
          response.incomplete_details.reason == 'max_output_tokens'
        if (response.status != 'completed' && !cut) return
        let reply = await delivery(
          response,
          responseItems(response),
          opts.images,
        )
        return cut ? { ...reply, cut: true } : reply
      }
    } finally {
      if (signal?.aborted) await cancelling(opts, client, id)
    }
  }

// The request as it is sent.
let wired = (opts: Options, req: Request, background = false) => {
  let prepared = body(req, opts.store, opts.images, opts.web ?? true)
  if (background) prepared.background = true
  return (opts.shape?.(prepared) ?? prepared) as ResponseRequest
}

let ask =
  (opts: Options, client: ReturnType<typeof transport>) =>
  async (req: Request): Promise<Reply> => {
    if (req.questions) {
      throw new ModelError(
        'questions',
        'The Responses API answers no typed questions',
      )
    }
    let responseId = ''
    let attempt: Awaited<ReturnType<typeof observePrefix>>
    let background = !!opts.background && !!req.onAck
    let signal = req.signal && opts.signal
      ? anySignal([req.signal, opts.signal])
      : req.signal ?? opts.signal
    try {
      // The endpoint decides support, including OAuth and custom deployments.
      // Never retry without the tool based on an ambiguous provider error.
      let started = Date.now()
      let selected = opts.images
      const textIndexes = new Map<string, number>()
      let wire = wired(opts, req, background)
      let output: Frame[] = []
      let receipt: MediaReceipt | undefined
      let checkpointed = false
      let deliveredCall = false
      let out = await client.run(
        wire,
        {
          submit: req.onSubmit || opts.submit
            ? async (request) => {
              wire = request
              await opts.submit?.(request)
              await submitted(req)
            }
            : undefined,
          sent: req.onPrefix
            ? async (payload) => {
              attempt = await observePrefix(req, payload, 'responses')
            }
            : undefined,
          omitRejectedReasoning: (request) => wire = request,
          signal,
          noRetry: () =>
            checkpointed || deliveredCall ||
            !!req.onText && textIndexes.size > 0,
          conversation: req.forkedFrom ?? req.conversation,
          ...req.stallTimeout == null
            ? {}
            : { stallMs: Math.max(0, req.stallTimeout) * 1000 },
          // Image payloads must never escape through diagnostic/event subscribers.
          event: async (event) => {
            let response = record(event.response) ? event.response : undefined
            let id = str(response?.id ?? event.response_id)
            if (id && !responseId) {
              responseId = id
              checkpointed ||= !!req.onAck
              await acknowledged(req, {
                [opts.provider ?? OPENAI_COMP]: { response_id: id },
              })
            }
            if (event.type == 'response.output_item.added') began(req)
            if (
              event.type == 'response.output_item.done' && record(event.item)
            ) {
              output.push(event.item)
              if (
                req.onCall && event.item.type == 'function_call' &&
                event.item.status !== 'incomplete' &&
                typeof event.item.call_id == 'string' &&
                typeof event.item.name == 'string' &&
                typeof event.item.arguments == 'string'
              ) {
                deliveredCall = true
                req.onCall(toolCall(event.item))
              }
            }
            let terminal = event.type == 'response.completed'
            let complete = terminal && response?.status == 'completed' &&
              typeof response.model == 'string'
            let partial =
              event.type == 'response.image_generation_call.partial_image' ||
              (event.type == 'response.output_item.done' &&
                record(event.item) &&
                event.item.type == 'image_generation_call')
            if ((terminal || partial) && responseId) {
              let { cost } = tokenUsage(response?.usage)
              receipt = {
                provider: opts.provider ?? OPENAI_COMP,
                call: req.call ?? responseId,
                id: responseId,
                model: str(response?.model, req.model),
                input: wire,
                response: {
                  api: 'responses',
                  response: response ?? { id: responseId },
                  items: output.length
                    ? [...output]
                    : Array.isArray(response?.output)
                    ? response.output
                    : [],
                  ...partial ? { event } : {},
                },
                complete,
                ...cost !== undefined ? { cost, costReported: true } : {},
              }
              checkpointed ||= !!opts.receipts || !!req.onReceipt ||
                !!req.onMedia
              await receivedMedia(req, receipt, opts.receipts)
            }
            if (
              (event.type == 'response.output_text.delta' ||
                event.type == 'response.refusal.delta') &&
              typeof event.delta == 'string'
            ) {
              const key = String(event.item_id ?? event.output_index)
              if (!textIndexes.has(key)) textIndexes.set(key, textIndexes.size)
              req.onText?.({
                index: textIndexes.get(key)!,
                id: key,
                text: event.delta,
              })
            }
            await opts.event?.(imageSafe(event))
          },
        },
      )
      let reply = await delivery(
        out.response,
        out.items.length ? out.items : responseItems(out.response),
        selected,
      )
      if (attempt) {
        Object.assign(attempt, { message: reply.id, usage: reply.usage })
      }
      if (receipt) await opts.receipts?.save({ ...receipt, reply })
      let limits = planLimits(out.limits, opts.account)
      return {
        ...reply,
        ...out.transport ? { transport: out.transport } : {},
        ...req.cachePrefix && explicitCache(req.model) &&
            reply.cacheExpiresAt === undefined
          ? { cacheExpiresAt: new Date(started + 1_800_000).toISOString() }
          : {},
        ...out.cut ? { cut: true } : {},
        ...limits.length ? { limits } : {},
      }
    } catch (error) {
      // A reply the API no longer keeps (past its retention, or deleted) is
      // no defect: asked again with the whole conversation, it passes.
      if (req.anchor && unanchored(error)) {
        throw new ModelError(UNANCHORED, (error as Error).message)
      }
      // Invalid request history is a caller defect, not an operational refusal.
      // Keep the transport exception (including provider details) healable.
      if (
        !(error instanceof ResponseError) ||
        error.code == 'invalid_request_error'
      ) throw error
      let { body, limits } = error
      let headers = limits && Object.keys(limits).length ? limits : undefined
      let read = planLimits(limits ?? {}, opts.account)
      let { usage } = tokenUsage(error.usage)
      throw Object.assign(
        new ModelError(
          error.code ?? error.kind,
          error.message,
          error.retry,
          body || headers ? { body, headers } : undefined,
        ),
        read.length ? { limits: read } : {},
        usage ? { usage } : {},
        'counted' in error && error.counted ? { counted: true } : {},
      )
    } finally {
      if (background && responseId && signal?.aborted) {
        await cancelling(opts, client, responseId)
      }
    }
  }

// The API's refusal of a `previous_response_id` it does not hold.
let unanchored = (error: unknown) =>
  error instanceof ResponseError &&
  (error.code == 'previous_response_not_found' ||
    error.status != null && error.status < 500 &&
      /previous[ _]response/i.test(`${error.message} ${error.body ?? ''}`))

let delivered = (receipt: MediaReceipt, opts: Options): Promise<Reply> => {
  let data = receipt.response
  if (
    !record(data) || data.api != 'responses' || !record(data.response) ||
    data.response.status != 'completed' ||
    typeof data.response.model != 'string' ||
    data.response.id != receipt.id ||
    !Array.isArray(data.items) || !data.items.every(record)
  ) {
    throw new ModelError('media_receipt', 'Invalid Responses receipt')
  }
  return delivery(data.response, data.items, opts.images)
}

let responseItems = (response: Frame): Frame[] =>
  Array.isArray(response.output) ? response.output.filter(record) : []

let delivery = async (
  response: Frame,
  output: Frame[],
  images?: Images,
): Promise<Reply> => {
  let artifacts = await generatedImages(output, images)
  let thinking = thought(output)
  let web = webReads(output)
  let tier = response.service_tier
  return {
    id: str(response.id),
    model: str(response.model),
    ...thinking ? { thought: thinking } : {},
    ...web.length ? { web } : {},
    ...tier == 'fast' || tier == 'priority'
      ? { serviceTier: 'fast' as const }
      : tier == 'default'
      ? { serviceTier: 'standard' as const }
      : {},
    ...response.cache_expires_at !== undefined
      ? { cacheExpiresAt: cacheExpiry(response.cache_expires_at) ?? null }
      : {},
    items: items(output),
    ...artifacts.length ? { artifacts } : {},
    ...searched(tokenUsage(response.usage), output),
  }
}

// The searches and pages of a reply's hosted web tool. OpenAI returns what was
// asked and none of what was read.
let webReads = (output: Frame[]): WebRead[] =>
  output.flatMap((o) => {
    if (o.type != 'web_search_call' || !record(o.action)) return []
    let { type, query, queries, url } = o.action
    let asked = str(url ?? query ?? (queries as string[] | undefined)?.[0])
    let tool = type == 'search' ? 'web_search' : 'web_fetch'
    return asked ? [{ tool, asked }] : []
  })

// What a reply's usage says with the hosted searches it ran, each billed at
// the model's `web_search` (@yaks/model `Usage.web_searches`): OpenAI counts
// them only as items of its output.
let searched = (
  reply: Pick<Reply, 'usage' | 'cost'>,
  output: Frame[],
): Pick<Reply, 'usage' | 'cost'> => {
  let n = output.filter((o) =>
    o.type == 'web_search_call' &&
    (!record(o.action) || o.action.type == 'search')
  ).length
  return n ? { ...reply, usage: { ...reply.usage, web_searches: n } } : reply
}

/** Preserve absence: an unreported cache count is not a cache miss. A
 * provider that reports what the request cost in dollars (OpenRouter's
 * `usage.cost`) answers it as the reply's `cost`; OpenAI reports none. */
export let tokenUsage = (raw: unknown): Pick<Reply, 'usage' | 'cost'> => {
  if (!raw || typeof raw != 'object') return {}
  let u = raw as Record<string, unknown>
  let detail = (key: string, field: string) => {
    let value = u[key]
    return value && typeof value == 'object'
      ? (value as Record<string, unknown>)[field]
      : undefined
  }
  let writes = detail('input_tokens_details', 'cache_write_tokens_details')
  let usage = Object.fromEntries(
    Object.entries({
      input_tokens: u.input_tokens,
      output_tokens: u.output_tokens,
      total_tokens: u.total_tokens,
      cached_tokens: detail('input_tokens_details', 'cached_tokens'),
      cache_write_tokens: detail('input_tokens_details', 'cache_write_tokens'),
      cache_write_12h_tokens: record(writes)
        ? writes.ttl_12h_tokens
        : undefined,
      reasoning_tokens: detail('output_tokens_details', 'reasoning_tokens'),
    }).filter(([, n]) =>
      typeof n == 'number' && Number.isSafeInteger(n) && n >= 0
    ),
  ) as Usage
  let cost = u.cost
  return {
    ...Object.keys(usage).length ? { usage } : {},
    ...typeof cost == 'number' && Number.isFinite(cost) && cost >= 0
      ? { cost }
      : {},
  }
}

/** Remove binary result fields from event observers, including nested response output. */
let imageSafe = <T>(value: T): T => {
  if (Array.isArray(value)) return value.map(imageSafe) as T
  if (!record(value)) return value
  let image = value.type == 'image_generation_call'
  return Object.fromEntries(
    Object.entries(value).filter(([key]) =>
      key != 'partial_image_b64' && !(image && key == 'result')
    ).map(([key, item]) => [key, imageSafe(item)]),
  ) as T
}
