// One implementation of the Responses HTTP protocol, shared by the
// provider-neutral Model adapter and
// callers that need provider-native items, usage, evidence, and frame hooks.
import { type Clock, parseUrl, sleep, system } from '@yaks/fp'
import { CODEX, type Credential as ProviderCredential } from './credential.ts'
import {
  asking,
  type Observe,
  type Operation,
  passing,
  READ,
  refusedBy,
} from '@yaks/model/asking'
import { jsonFrames } from '@yaks/model/sse'
import { STALL_TIMEOUT, watchdog } from '@yaks/model/stall'
import { backoff, blocked, limited, transient, waitOf } from './retry.ts'
import { responsesSocket } from './socket.ts'

/** A bearer; omitted base uses the public API (or the transport's base). */
export type TransportCredential = Omit<ProviderCredential, 'base'> & {
  base?: string
}

export type CredentialSource = {
  get: () => TransportCredential | Promise<TransportCredential>
  refresh?: (
    stale: TransportCredential,
  ) => TransportCredential | Promise<TransportCredential>
  /** A safe, caller-authored recovery instruction; never a loader exception. */
  hint?: string
}

let PUBLIC = 'https://api.openai.com/v1'

/** Stable credential fault text for callers that schedule sign-in recovery. */
export let CREDENTIAL_FAULT = 'responses: credential unavailable'

export type ResponseRequest = {
  model: string
  input: unknown
  [name: string]: unknown
}

export type ResponseEvent = {
  type: string
  [name: string]: unknown
}

export type ResponseItem = {
  type: string
  [name: string]: unknown
}

export type ResponseUsage = {
  input: number
  cached: number
  output: number
  reasoning: number
  raw: Record<string, unknown>
}

export type RateLimits = Record<string, string>

export type ResponseResult = {
  model: string
  items: ResponseItem[]
  unknown: ResponseEvent[]
  unknownItems: ResponseItem[]
  usage?: ResponseUsage
  response: Record<string, unknown>
  limits: RateLimits
  transport?: 'websocket'
  /** The response stopped at `max_output_tokens`: its last item is unfinished. */
  cut?: boolean
}

export type ResponseFault = Error & {
  status?: number
  code?: string
  retry?: { after: number }
  /** how long the provider asked to wait, in milliseconds, when it answered */
  wait?: number
  limits?: RateLimits
  evidence?: ResponseEvent[]
  items?: ResponseItem[]
  /** what the provider sent, redacted: an error status's body, or the event
   * that ended the stream */
  body?: string
  /** the usage the event that ended the stream reported, as OpenAI sent it */
  usage?: unknown
}

/** HTTP-edge policy. No environment, filesystem, or Tasks dependencies. */
export type ResponseOptions = {
  /** Keep response ids usable as anchors on the public API. Default false. */
  store?: boolean
  /** Scrub all credentials held by this client from frames and diagnostics.
   * Default false; enable at a boundary that records provider output. */
  redact?: boolean
  credentials: CredentialSource
  authentication?: 'required' | 'optional'
  base?: string
  fetch?: typeof fetch
  /** hears how the endpoint fares (@yaks/model `Lent.observe`) */
  observe?: Observe
  /** the service the endpoint is counted as; OpenAI or Codex by its base */
  service?: string
  /** Reuse a Worker WebSocket for saved continuations on the public API. */
  socket?: readonly string[]
  headers?: Record<string, string>
  /** Additional attempts for credential loads and transient HTTP failures;
   * default 2 (three total attempts). Wire backoff is 1s, 4s, then capped at
   * 60s; Retry-After may extend it, up to 60s. */
  retries?: number
  /** How long a transient HTTP failure may go on being retried once `retries`
   * is spent — a backend outage fails every attempt the same way, and five
   * seconds of patience is not an outage. 0 (the default) stops at `retries`;
   * the wait is the same backoff, so the total is wall-clock, not attempts. */
  patienceMs?: number
  /** How a backoff waits; default a sleep on `clock`. */
  pause?: (ms: number) => Promise<void>
  /** The time the watchdog, backoff, Retry-After dates and `reach`'s timeout
   * keep. Default the runtime's (@yaks/fp `system`). */
  clock?: Clock
  id?: () => string
  /** Replace default body shaping for compatible providers. */
  shape?: (request: ResponseRequest) => Record<string, unknown>
  /** Abort a connection, first frame, or inter-frame gap with no progress for
   * this long, in milliseconds; default @yaks/model/stall `STALL_TIMEOUT`.
   * 0 disables the watchdog. */
  stallMs?: number
}

/** Per-exchange cancellation and a hook for every parsed frame (after redaction). */
export type RunOptions = {
  /** Await durable submission immediately before POST. Its presence forbids
   * replay, including authentication refresh, after an uncertain outcome. */
  submit?: (request: ResponseRequest) => unknown
  sent?: (payload: string) => Promise<void>
  /** Correct an HTTP 400 that explicitly rejects reasoning.effort. Receives
   * the corrected wire request; does not claim a second paid submission. */
  omitRejectedReasoning?: (request: ResponseRequest) => void
  /** Do not replay once callers expose partial output. Checked after failure. */
  noRetry?: boolean | (() => boolean)
  /** Stable conversation affinity. Local Codex probes observed reuse with
   * `session_id`; upstream emits `session-id`. Keep the measured form until
   * an independently warmed comparison justifies changing it. The Codex
   * backend reads nothing back under a new one, whatever `prompt_cache_key`
   * says, so a fork sends the one its prefix was cached under. Cache reuse
   * remains the provider's decision, never guaranteed by this header. */
  conversation?: string
  signal?: AbortSignal
  /** This exchange's own `ResponseOptions.stallMs`. */
  stallMs?: number
  event?: (event: ResponseEvent) => unknown
}

let knownEvents = new Set([
  'response.created',
  'response.in_progress',
  'response.completed',
  'response.web_search_call.in_progress',
  'response.web_search_call.searching',
  'response.web_search_call.completed',
  'response.failed',
  'response.incomplete',
  'response.output_item.added',
  'response.output_item.done',
  'response.content_part.added',
  'response.content_part.done',
  'response.output_text.delta',
  'response.output_text.done',
  'response.refusal.delta',
  'response.refusal.done',
  'response.reasoning_summary_part.added',
  'response.reasoning_summary_part.done',
  'response.reasoning_summary_text.delta',
  'response.reasoning_summary_text.done',
  'response.function_call_arguments.delta',
  'response.function_call_arguments.done',
  'error',
])

let knownItems = new Set([
  'image_generation_call',
  'web_search_call',
  'message',
  'reasoning',
  'function_call',
  'compaction',
  'custom_tool_call',
])

let record = (value: unknown): value is Record<string, unknown> =>
  value != null && typeof value == 'object' && !Array.isArray(value)

/** An HTTP or connection failure. `kind` is stable even when the provider
 * supplies no code. */
export class ResponseError extends Error {
  status?: number
  code?: string
  limits?: RateLimits
  evidence?: ResponseEvent[]
  items?: ResponseItem[]
  body?: string
  usage?: unknown

  constructor(public kind: string, message: string) {
    super(message)
    this.name = 'ResponseError'
  }

  /** How long the provider asked to wait, in milliseconds, when it answered. */
  wait = 0

  get retry(): { after: number } | undefined {
    return transient(this) ? { after: this.wait } : undefined
  }
}

let fault = (
  kind: string,
  message: string,
  fields: Omit<ResponseFault, keyof Error> = {},
): ResponseError => Object.assign(new ResponseError(kind, message), fields)

// A failure's line, in the provider's own words: what ended the request, then
// its code and its message, and for a rate limit (`limit`, the wait it asked
// for) that it is one.
let said = (what: string, detail: (string | undefined)[], limit?: number) => {
  let words = detail.filter(Boolean).join(': ')
  let rate = limit == null
    ? ''
    : ` (rate limited${
      limit ? `; asked to wait ${Math.round(limit / 100) / 10}s` : ''
    })`
  return `responses: ${what}${words ? ` — ${words}` : ''}${rate}`
}

let scrub = (value: unknown, secrets: string[]): unknown => {
  if (typeof value == 'string') {
    let text = value
    for (let secret of secrets) {
      if (secret) text = text.replaceAll(secret, '[redacted]')
    }
    return text
  }
  if (Array.isArray(value)) return value.map((item) => scrub(item, secrets))
  if (!record(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => [name, scrub(item, secrets)]),
  )
}

let safe = (value: unknown, secrets: string[]) => {
  let clean = scrub(value, secrets)
  if (!record(clean)) {
    throw fault('malformed_stream', 'responses: expected an object')
  }
  return clean
}

/** A short machine token — a fault code, a class name, an incomplete reason. */
let codeOf = (value: unknown) =>
  typeof value == 'string' && /^[\w.:-]{1,64}$/.test(value) ? value : undefined

// Fetch failures often hide the useful network error in `cause`. Carry enough
// of that chain into a failed session to diagnose the next outage, without
// recording credentials or URL parameters from a custom endpoint.
let networkReason = (error: unknown, secrets: string[]) => {
  let parts: string[] = []
  for (let n = 0; n < 3 && error instanceof Error; n++) {
    let code = codeOf((error as Error & { code?: unknown }).code)
    let name = code ?? codeOf(error.name) ?? 'Error'
    let message = error.message.replace(/https?:\/\/[^\s)]+/g, '[endpoint]')
    let clean = scrub(message, secrets) as string
    parts.push(clean ? `${name}: ${clean}` : name)
    error = error.cause
  }
  return parts.join(' <- ').slice(0, 400)
}

// An HTTP-error body carries both a short machine `code` and the human
// `message` naming what it rejected ("No tool output for function call …").
// A failed session stamps only the fault's .message, so the reason is the
// half that makes the failure diagnosable — carry both through, redacted.
let explain = (body: string, secrets: string[]) => {
  let parsed: unknown
  try {
    parsed = scrub(JSON.parse(body), secrets)
  } catch {
    let reason = scrub(body, secrets)
    return typeof reason == 'string' && reason.trim()
      ? { reason: reason.trim() }
      : {}
  }
  if (!record(parsed)) {
    return typeof parsed == 'string' && parsed.trim()
      ? { reason: parsed.trim() }
      : {}
  }
  let error = record(parsed.error)
    ? parsed.error
    : record(parsed.detail)
    ? parsed.detail
    : parsed
  let code = codeOf(error.code) ?? codeOf(error.type)
  let detail = typeof parsed.detail == 'string' ? parsed.detail : undefined
  let reason = typeof error.message == 'string' && error.message.trim()
    ? error.message.trim()
    : detail?.trim()
    ? detail.trim()
    : undefined
  return { code, reason, param: error.param }
}

let rejectedEffort = (param: unknown, reason: string | undefined) =>
  param === 'reasoning.effort' || param == null &&
    reason ===
      "Unsupported parameter: 'reasoning.effort' is not supported with this model."

// The Codex endpoint refuses these; the public API accepts them.
let forCodex = (
  { max_output_tokens: _, prompt_cache_options: __, ...rest }: Record<
    string,
    unknown
  >,
): Record<string, unknown> => ({
  ...rest,
  ...Array.isArray(rest.input)
    ? {
      input: rest.input.map((item) =>
        record(item) && Array.isArray(item.content)
          ? {
            ...item,
            content: item.content.map((part) => {
              if (!record(part)) return part
              let { prompt_cache_breakpoint: _, ...kept } = part
              return kept
            }),
          }
          : item
      ),
    }
    : {},
})

let withoutEffort = (
  request: Record<string, unknown>,
): Record<string, unknown> | undefined => {
  let { reasoning } = request
  if (!record(reasoning) || !('effort' in reasoning)) return
  let rest = { ...reasoning }
  delete rest.effort
  // The adapter asks for this summary by default. A model that rejects the
  // effort field may not support the entire reasoning block.
  if (rest.summary === 'auto') delete rest.summary
  let revised = { ...request }
  if (Object.keys(rest).length) revised.reasoning = rest
  else delete revised.reasoning
  return revised
}

let eventCode = (frame: ResponseEvent | undefined) => {
  if (!frame) return undefined
  let response = record(frame.response) ? frame.response : frame
  let error = record(response.error) ? response.error : undefined
  // A nested error names its class in `type` when `code` is null. A bare error
  // frame's own `type` is the event name ('error'), never the fault's class.
  return error
    ? codeOf(error.code) ?? codeOf(error.type)
    : codeOf(response.code)
}

// The provider's own words for a stream's failure: the message of the error it
// carried, which names what went wrong where the code is only `unknown`.
let eventMessage = (frame: ResponseEvent | undefined) => {
  if (!frame) return undefined
  let response = record(frame.response) ? frame.response : frame
  let error = record(response.error) ? response.error : response
  let message = typeof error.message == 'string' ? error.message.trim() : ''
  return message || undefined
}

let incomplete = (frame: ResponseEvent | undefined) => {
  if (frame?.type != 'response.incomplete') return undefined
  let response = record(frame.response) ? frame.response : {}
  let details = record(response.incomplete_details)
    ? response.incomplete_details
    : {}
  return codeOf(details.reason)
}

// The headers that speak of the account's limits: Retry-After, the API's
// rate limits, and the Codex backend's plan windows and credits
// (`x-codex-primary-used-percent`, …), but not the opaque turn state it hands
// back beside them.
let limitName = (name: string) =>
  name == 'retry-after' || name.startsWith('x-ratelimit-') ||
  name.startsWith('x-codex-') && name != 'x-codex-turn-state'

let limits = (headers: Headers): RateLimits => {
  let out: RateLimits = {}
  headers.forEach((value, name) => {
    if (limitName(name.toLowerCase())) out[name.toLowerCase()] = value
  })
  return out
}

/** Decode SSE across arbitrary byte chunks, including CRLF and a final frame
 * without a blank line. The reader is released even if a consumer throws. */
export let frames = (
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<ResponseEvent> =>
  jsonFrames(
    body,
    (kind, message) =>
      kind == 'stalled'
        ? fault(kind, 'responses: stream stalled')
        : fault(kind, message),
    (value) => {
      if (typeof value.type != 'string') {
        throw fault('malformed_stream', 'responses: stream event has no type')
      }
    },
  ) as AsyncGenerator<ResponseEvent>

let usage = (value: unknown): ResponseUsage | undefined => {
  if (!record(value)) return undefined
  let input = record(value.input_tokens_details)
    ? value.input_tokens_details
    : {}
  let output = record(value.output_tokens_details)
    ? value.output_tokens_details
    : {}
  return {
    input: Number(value.input_tokens ?? 0),
    cached: Number(input.cached_tokens ?? 0),
    output: Number(value.output_tokens ?? 0),
    reasoning: Number(output.reasoning_tokens ?? 0),
    raw: value,
  }
}

let terminal = async (
  events: AsyncIterable<ResponseEvent>,
  headers: Headers,
  secrets: string[],
  clock: Clock,
  notify?: RunOptions['event'],
  kick?: () => void,
): Promise<ResponseResult> => {
  // Headers arrived; reset the deadline for the wait on the first frame, then on
  // every frame the gap to the next one.
  kick?.()
  let items: ResponseItem[] = []
  let unknown: ResponseEvent[] = []
  let completed: Record<string, unknown> | undefined
  let ended: ResponseEvent | undefined
  let cut = false
  for await (let parsed of events) {
    let frame =
      (secrets.length ? safe(parsed, secrets) : parsed) as ResponseEvent
    kick?.()
    await notify?.(frame)
    kick?.()
    if (!knownEvents.has(frame.type)) unknown.push(frame)
    if (frame.type == 'response.output_item.done') {
      let item = safe(frame.item, secrets)
      if (typeof item.type != 'string') {
        throw fault('malformed_stream', 'responses: completed item has no type')
      }
      items.push(item as ResponseItem)
    }
    // A response stopped at its output limit is a reply cut short; one
    // incomplete for any other reason failed.
    let stopped = incomplete(frame) == 'max_output_tokens'
    if (frame.type == 'response.completed' || stopped) {
      cut = stopped
      completed = safe(frame.response, secrets)
    } else if (
      frame.type == 'response.failed' ||
      frame.type == 'response.incomplete' ||
      frame.type == 'error'
    ) ended = frame
  }
  // A 200 that ends in an overload still carries the account's rate-limit
  // headers; pass them along so the backoff honors a Retry-After sent there,
  // and keep the event that ended it, as sent, for whoever reads the failure.
  let failing = (kind: string, frame?: Record<string, unknown>) => {
    let reason = eventMessage(frame as ResponseEvent)
    let code = blocked(eventCode(frame as ResponseEvent), reason) ??
      incomplete(frame as ResponseEvent)
    // A request that failed or stopped short says what it used.
    let answered = frame?.response
    let used = record(answered) ? answered.usage : frame?.usage
    let kept = limits(headers)
    let wait = waitOf(kept['retry-after'], reason ?? '', clock.now())
    let rate = limited(200, code) ? wait : undefined
    return fault(kind, said(kind, [code, reason], rate), {
      ...typeof frame?.status == 'number' ? { status: frame.status } : {},
      code,
      limits: kept,
      wait,
      ...frame ? { body: JSON.stringify(frame) } : {},
      ...record(used) ? { usage: used } : {},
      evidence: frame ? [...unknown, frame as ResponseEvent] : unknown,
      items,
    })
  }
  if (!completed) {
    throw failing(
      ended?.type?.replace('response.', '') ?? 'disconnected',
      ended,
    )
  }
  if (completed.status != (cut ? 'incomplete' : 'completed')) {
    throw failing('failed', completed)
  }
  if (typeof completed.model != 'string') {
    throw fault(
      'malformed_stream',
      'responses: completion names no serving model',
    )
  }
  return {
    model: completed.model,
    items,
    unknown,
    unknownItems: items.filter((item) => !knownItems.has(item.type)),
    usage: usage(completed.usage),
    response: completed,
    limits: limits(headers),
    ...cut ? { cut } : {},
  }
}

let credential = (value: TransportCredential, optional = false) => {
  if (!optional && !value.token?.trim()) {
    throw fault('no_credential', 'responses: no credential')
  }
  return value
}

let credentials = async (
  load: () => TransportCredential | Promise<TransportCredential>,
  message: string,
  pause: (ms: number) => Promise<void>,
  optional = false,
  retries = 0,
  hint?: string,
  redact = false,
) => {
  for (let failures = 0;; failures++) {
    try {
      return credential(await load(), optional)
    } catch (error) {
      if (failures >= retries) {
        let reason = hint ??
          (!redact && error instanceof Error ? error.message : undefined)
        throw fault(
          'no_credential',
          reason ? `${message} — ${reason}` : message,
        )
      }
      await pause(200 * 2 ** failures)
    }
  }
}

export let request = (
  value: ResponseRequest,
  store = false,
): ResponseRequest => {
  let include = Array.isArray(value.include) ? [...value.include] : []
  if (!include.includes('reasoning.encrypted_content')) {
    include.push('reasoning.encrypted_content')
  }
  return { ...value, include, store, stream: true }
}

// What the input token count reads of a request: the fields that make its
// input, never how it is run, stored or cached, which it refuses.
let COUNTED = [
  'model',
  'input',
  'instructions',
  'tools',
  'tool_choice',
  'parallel_tool_calls',
  'previous_response_id',
  'reasoning',
  'text',
  'truncation',
]
let countable = (value: ResponseRequest) =>
  Object.fromEntries(
    Object.entries(value).filter(([key]) => COUNTED.includes(key)),
  )

// How long a reply waits for a socket before it goes over HTTP.
let HANDSHAKE = 800
// How long a connection opened ahead of any request may take. Nobody waits on
// it, and a page's opening keeps its process busy enough to pass `HANDSHAKE`
// before the answer is read.
let WARMING = 10_000

/** The provider-native transport. `run` reads through EOF; `reach` probes
 * connectivity, not authorization. Neither keeps conversation state. */
export let transport = (options: ResponseOptions): {
  run: (value: ResponseRequest, run?: RunOptions) => Promise<ResponseResult>
  warm: (name: string) => Promise<void>
  get: (
    response: string,
    signal?: AbortSignal,
  ) => Promise<Record<string, unknown> | undefined>
  cancel: (response: string) => Promise<void>
  /** The input tokens the endpoint counts a request at, its previous
   * response and framing included: what it bills as that request's input. */
  count: (value: ResponseRequest, signal?: AbortSignal) => Promise<number>
  reach: () => Promise<boolean>
} => {
  let fetcher = options.fetch ?? fetch
  let base = options.base?.replace(/\/$/, '')
  let retries = Math.max(0, options.retries ?? 2)
  let patienceMs = Math.max(0, options.patienceMs ?? 0)
  let stallMs = Math.max(0, options.stallMs ?? STALL_TIMEOUT * 1000)
  let clock = options.clock ?? system
  let time: Clock = options.pause ? { ...clock, pause: options.pause } : clock
  let heard = { clock: time, observe: options.observe }
  // An endpoint of the config's own is an upstream of its own, by its host.
  let service = (endpoint: string): Pick<Operation, 'service' | 'scope'> =>
    options.service
      ? { service: options.service }
      : endpoint == CODEX
      ? { service: 'codex' }
      : endpoint == PUBLIC
      ? { service: 'openai' }
      : { service: 'openai', scope: parseUrl(endpoint)?.host ?? 'custom' }
  // An upgrade is asked for once: a request it fails goes over HTTP. One a
  // reply waits on is given up after `HANDSHAKE`, which is our haste and says
  // nothing of the service, so only a warming one counts its time running out.
  let upgrade = (warming: boolean): typeof fetch => (input, init) =>
    asking(
      {
        service: 'openai',
        name: 'responses socket',
        attemptTimeout: warming ? WARMING : HANDSHAKE,
        transient: ({ error }) =>
          warming ||
          !(error instanceof DOMException && error.name == 'TimeoutError'),
      },
      async (signal) => {
        let reply = await fetcher(input, { ...init, signal })
        if (!passing(reply.status)) return reply
        await reply.body?.cancel()
        throw refusedBy(reply.status, 'responses: no socket')
      },
      { ...heard, signal: init?.signal ?? undefined },
    )
  let connect = options.socket?.length && responsesSocket(clock)
  let pause = options.pause ?? ((ms: number) => sleep(ms, undefined, clock))
  let id = options.id ?? (() => crypto.randomUUID())
  // Refresh replaces the credential at the HTTP edge, but completed provider
  // items from later turns may still echo something seen before the refresh.
  // Keep every credential this transport has held as a redaction term for its
  // whole lifetime; none of them leave this closure.
  let secrets: string[] = []
  let remember = (auth: TransportCredential) => {
    if (!options.redact) return
    for (let value of [auth.token, auth.account ?? '']) {
      if (value && !secrets.includes(value)) secrets.push(value)
    }
  }
  let endpointOf = (auth: TransportCredential) =>
    (base ?? auth.base ?? PUBLIC).replace(/\/$/, '')
  let headersOf = (auth: TransportCredential) => {
    let headers = new Headers(options.headers)
    if (auth.token) headers.set('authorization', `Bearer ${auth.token}`)
    if (auth.account) headers.set('chatgpt-account-id', auth.account)
    return headers
  }
  let socketFor = (name: string, endpoint: string) =>
    connect && options.store && endpoint == PUBLIC &&
    options.socket?.includes(name)
  let openingSocket = async (
    endpoint: string,
    headers: Headers,
    signal?: AbortSignal,
    warming = false,
  ) =>
    connect
      ? await connect(upgrade(warming), endpoint, headers, signal)
      : undefined
  let warming: Promise<boolean> | undefined
  // Whether the connection being warmed opened, in the time a reply waits.
  let warmed = (opening: Promise<boolean>) =>
    new Promise<boolean>((done) => {
      let cancel = clock.after(HANDSHAKE, () => done(false))
      opening.catch(() => false).then((opened) => {
        cancel()
        done(opened)
      })
    })
  let warm = async (name: string) => {
    if (!connect || !options.store || !options.socket?.includes(name)) return
    let auth = await credentials(
      options.credentials.get,
      CREDENTIAL_FAULT,
      pause,
      options.authentication == 'optional',
      0,
      options.credentials.hint,
      options.redact,
    )
    let endpoint = endpointOf(auth)
    if (!socketFor(name, endpoint)) return
    if (warming) {
      await warming
      return
    }
    warming = openingSocket(endpoint, headersOf(auth), undefined, true).then(
      (socket) => {
        socket?.release(true)
        return !!socket
      },
    )
    try {
      await warming
    } finally {
      warming = undefined
    }
  }

  let run = async (
    value: ResponseRequest,
    run: RunOptions = {},
  ): Promise<ResponseResult> => {
    let auth = await credentials(
      options.credentials.get,
      CREDENTIAL_FAULT,
      pause,
      options.authentication == 'optional',
      retries,
      options.credentials.hint,
      options.redact,
    )
    remember(auth)
    let refreshed = false
    let corrected = false
    let waited = 0
    let requestId = id()
    let shaped = options.shape?.(value) ?? request(value, options.store)
    let prepare = () => {
      let endpoint = endpointOf(auth)
      let sent =
        (endpoint == CODEX ? forCodex(shaped) : shaped) as ResponseRequest
      let payload: string | undefined
      let headers = headersOf(auth)
      headers.set('accept', 'text/event-stream')
      headers.set('content-type', 'application/json')
      headers.set('x-client-request-id', requestId)
      if (endpoint == CODEX && run.conversation) {
        headers.set('session_id', run.conversation)
      }
      return {
        endpoint,
        sent,
        headers,
        body: () => payload ??= JSON.stringify(sent),
      }
    }
    let prepared = prepare()
    let hookFailed = false
    let overSocket = false
    // Nothing of a failed attempt is committed, so a generation nobody was
    // shown is asked for again whole, with the same body and correlation id.
    // One its caller guards (`submit`), has shown or sent over a socket is not.
    // Patience outlasts the attempt count: an outage fails every attempt the
    // same way, and a caller that states how long it can wait rides one out.
    let operation: Operation = {
      ...service(prepared.endpoint),
      name: 'responses',
      replay: { kind: 'read' },
      attempts: run.submit ? 1 : patienceMs ? Infinity : retries + 1,
      transient: ({ error }) =>
        !hookFailed && error instanceof ResponseError && transient(error),
      retryDelay: ({ error }, sent) => {
        if (
          overSocket ||
          (typeof run.noRetry == 'function' ? run.noRetry() : run.noRetry) ||
          sent > retries && waited >= patienceMs
        ) return
        let wait = Math.max(backoff(sent - 1), (error as ResponseError).wait)
        waited += wait
        return wait
      },
    }
    // One attempt. A refused credential or parameter is corrected within it:
    // the provider said it generated nothing.
    let attempt = async (signal: AbortSignal): Promise<ResponseResult> => {
      while (true) {
        signal.throwIfAborted()
        let { endpoint, sent, headers } = prepared

        let socket: Awaited<ReturnType<typeof openingSocket>>
        if (
          typeof shaped.model == 'string' &&
          socketFor(shaped.model, endpoint) &&
          !corrected && run.conversation && shaped.store !== false &&
          shaped.previous_response_id && !shaped.background
        ) {
          if (!warming || await warmed(warming)) {
            socket = await openingSocket(endpoint, headers, signal)
          }
        }
        overSocket = !!socket
        // A socket encodes its own frame. Keep a serialized body only for HTTP
        // retries, before calling the submit hook, as on the original send.
        let payload = socket ? undefined : prepared.body()
        try {
          if (!corrected) await run.submit?.(sent)
          signal.throwIfAborted()
        } catch (error) {
          socket?.release(true)
          throw error
        }

        // One deadline spans this whole exchange — the connect, the wait on the
        // first frame, and every mid-stream gap — each frame pushing it forward.
        // A trip aborts its own signal, not the caller's, so the throw below is a
        // named stall the caller can fail on, never a silent hang.
        let dog = watchdog(
          Math.max(0, run.stallMs ?? stallMs),
          clock,
          signal,
        )
        let notify = async (event: ResponseEvent) => {
          try {
            await run.event?.(event)
          } catch (error) {
            hookFailed = true
            throw error
          }
        }
        try {
          if (socket) {
            let complete = false
            try {
              let reply = await terminal(
                socket.events(shaped, dog.signal, run.sent),
                socket.headers,
                secrets,
                clock,
                notify,
                dog.kick,
              )
              complete = true
              return { ...reply, transport: 'websocket' }
            } catch (error) {
              if (error instanceof ResponseError || hookFailed) throw error
              throw fault(
                'disconnected',
                'responses: socket closed during generation',
              )
            } finally {
              socket.release(complete)
            }
          }
          let response: Response
          try {
            if (payload != null) await run.sent?.(payload)
            response = await fetcher(`${endpoint}/responses`, {
              method: 'POST',
              headers,
              body: payload,
              signal: dog.signal,
            })
          } catch (error) {
            if (dog.stalled()) {
              throw fault('stalled', 'responses: transport stalled')
            }
            if (signal.aborted || (error as Error)?.name == 'AbortError') {
              throw error
            }
            let reason = networkReason(error, secrets)
            throw fault(
              'transport',
              `responses: transport failed${reason ? ` — ${reason}` : ''}`,
            )
          }

          if (
            response.status == 401 &&
            !run.submit &&
            !refreshed &&
            options.credentials.refresh
          ) {
            dog.close()
            await response.body?.cancel()
            auth = await credentials(
              () => options.credentials.refresh!(auth),
              'responses: credential refresh failed',
              pause,
              options.authentication == 'optional',
              retries,
              undefined,
              options.redact,
            )
            remember(auth)
            prepared = prepare()
            refreshed = true
            continue
          }
          dog.kick()
          if (!response.ok) {
            // Once HTTP has refused the request its status wins, even if its
            // diagnostic body drops. A broken 401 body is not a retryable 200.
            let body = await response.text().catch(() => '')
            let status = response.status
            let { code, reason, param } = explain(body, secrets)
            if (
              status == 400 && code == 'unsupported_parameter' && !corrected &&
              run.omitRejectedReasoning && rejectedEffort(param, reason) &&
              !dog.signal?.aborted &&
              !(typeof run.noRetry == 'function' ? run.noRetry() : run.noRetry)
            ) {
              let revised = withoutEffort(shaped)
              if (revised) {
                // The provider rejected the request before starting generation.
                // Correct the payload once under the same submission claim.
                shaped = revised
                prepared = prepare()
                run.omitRejectedReasoning(prepared.sent)
                corrected = true
                continue
              }
            }
            let kept = limits(response.headers)
            let wait = waitOf(kept['retry-after'], reason ?? '', clock.now())
            let rate = limited(status, code) ? wait : undefined
            throw fault(
              `http_${status}`,
              said(`HTTP ${status}`, [reason], rate),
              {
                status,
                code,
                limits: kept,
                wait,
                ...body ? { body: scrub(body, secrets) as string } : {},
              },
            )
          }
          if (!response.body) {
            throw fault('no_stream', 'responses: provider returned no stream')
          }
          return await terminal(
            frames(response.body),
            response.headers,
            secrets,
            clock,
            notify,
            dog.kick,
          )
        } catch (error) {
          if (signal.aborted || hookFailed) throw error
          if (
            dog.stalled() &&
            !(error instanceof ResponseError && error.kind == 'stalled')
          ) throw fault('stalled', 'responses: stream stalled')
          throw error
        } finally {
          dog.close()
        }
      }
    }
    return await asking(operation, attempt, { ...heard, signal: run.signal })
  }

  // A connectivity probe distinct from "credentials exist": reach the serving
  // endpoint and report whether the transport got there at all. Any HTTP answer
  // — even 401 or 5xx — proves the endpoint is reachable; only a network failure
  // or a bounded timeout (the silent hang `run` guards mid-stream) reads as
  // unreachable. A readiness gate pairs this with the account's signed-in state,
  // so a machine that cannot reach the provider drops out of the dispatch
  // rotation (T-24135).
  let reach = async (): Promise<boolean> => {
    let auth: TransportCredential
    try {
      auth = await credentials(
        options.credentials.get,
        CREDENTIAL_FAULT,
        pause,
        options.authentication == 'optional',
      )
    } catch {
      return false
    }
    remember(auth)
    let headers = new Headers(options.headers)
    headers.set('accept', 'application/json')
    if (auth.token) headers.set('authorization', `Bearer ${auth.token}`)
    if (auth.account) headers.set('chatgpt-account-id', auth.account)
    let endpoint = (base ?? auth.base ?? PUBLIC)
      .replace(/\/$/, '')
    try {
      await asking(
        {
          ...service(endpoint),
          name: 'reach',
          attemptTimeout: 5000,
          transient: () => true,
        },
        async (signal) => {
          let response = await fetcher(`${endpoint}/models`, {
            method: 'GET',
            headers,
            signal,
          })
          await response.body?.cancel()
        },
        heard,
      )
      return true
    } catch {
      return false
    }
  }

  // One JSON exchange beside a run: undefined where the endpoint has no such
  // thing (404).
  let exchange = async (
    path: string,
    what: string,
    method: 'GET' | 'POST',
    signal?: AbortSignal,
    payload?: unknown,
  ): Promise<Record<string, unknown> | undefined> => {
    let auth = await credentials(
      options.credentials.get,
      CREDENTIAL_FAULT,
      pause,
      options.authentication == 'optional',
      retries,
      options.credentials.hint,
      options.redact,
    )
    remember(auth)
    let headers = new Headers(options.headers)
    headers.set('accept', 'application/json')
    if (auth.token) headers.set('authorization', `Bearer ${auth.token}`)
    if (auth.account) headers.set('chatgpt-account-id', auth.account)
    if (payload) headers.set('content-type', 'application/json')
    let endpoint = (base ?? auth.base ?? PUBLIC)
      .replace(/\/$/, '')
    // Each reads, or cancels what a second cancel leaves cancelled.
    return await asking(
      {
        ...service(endpoint),
        name: what,
        ...READ,
        transient: ({ error }) =>
          error instanceof ResponseError && transient(error),
      },
      async (stop) => {
        let dog = watchdog(stallMs, clock, stop)
        try {
          let answer = await fetcher(endpoint + path, {
            method,
            headers,
            ...payload ? { body: JSON.stringify(payload) } : {},
            signal: dog.signal,
          })
          if (answer.status == 404) {
            await answer.body?.cancel()
            return
          }
          if (!answer.ok) {
            await answer.body?.cancel()
            throw fault(
              'http_' + answer.status,
              `responses: ${what} returned HTTP ${answer.status}`,
              { status: answer.status },
            )
          }
          return safe(await answer.json(), secrets)
        } catch (error) {
          stop.throwIfAborted()
          if (error instanceof ResponseError) throw error
          throw fault('transport', `responses: could not read ${what}`)
        } finally {
          dog.close()
        }
      },
      { ...heard, signal },
    )
  }
  let background = (
    response: string,
    method: 'GET' | 'POST',
    signal?: AbortSignal,
  ) =>
    exchange(
      '/responses/' + encodeURIComponent(response) +
        (method == 'POST' ? '/cancel' : ''),
      'background request',
      method,
      signal,
    )
  let count = async (value: ResponseRequest, signal?: AbortSignal) => {
    let answer = await exchange(
      '/responses/input_tokens',
      'input token count',
      'POST',
      signal,
      countable(value),
    )
    let n = answer?.input_tokens
    if (typeof n != 'number' || !Number.isSafeInteger(n) || n < 0) {
      throw fault('transport', 'responses: no input token count')
    }
    return n
  }
  return {
    run,
    warm,
    reach,
    get: (response, signal) => background(response, 'GET', signal),
    cancel: async (response) => {
      await background(response, 'POST')
    },
    count,
  }
}
