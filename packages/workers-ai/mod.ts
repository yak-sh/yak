import {
  type Catalogue,
  listing,
  modelInfo,
  nativeReads,
  offered,
  type Published,
} from './list.ts'
import { type Clock, type Scope, toBase64 } from '@yaks/fp'
import { call, type Observe, original } from '@yaks/outside'
import { busy, message, running, transient } from './outside.ts'
export { requestTimedOut } from './outside.ts'
export {
  listed,
  listing,
  modelInfo,
  pagePrice,
  type Published,
} from './list.ts'
/**
 * @yaks/workers-ai implements @yaks/model's {@link Model} over Cloudflare
 * Workers AI, through the `AI` binding a Worker is given. The binding is the
 * authorization: there is no key, no endpoint and nothing to sign in to.
 *
 * ```ts
 * import { workersAi } from '@yaks/workers-ai'
 *
 * let ai = { run: () => Promise.resolve({ response: 'Hello' }) }
 * let reply = await workersAi(ai)({
 *   model: '@cf/deepseek-ai/deepseek-v4.1-flash-1017',
 *   items: [{ kind: 'user', text: 'Hi' }],
 *   tools: [],
 * })
 * ```
 *
 * A request becomes chat `messages`, and the reply is read in either shape the
 * catalog answers: the binding's own (`response`, a flat `tool_calls`) or
 * OpenAI's (`choices[0].message`). Workers AI keeps nothing between requests,
 * so every request carries the whole conversation and the model has no anchor.
 *
 * A request asking typed questions goes to a structured model such as Jev
 * (`typesafe/jev`) as `{state, questions}`: the same messages are the state,
 * and the questions travel as they were asked. Its answers come back by
 * question; a reply with none is a defect, since a model that takes no
 * questions refuses them at the binding.
 *
 * @module
 */

import {
  type Answer,
  began,
  generatedBytes,
  type Item,
  type MediaReceipt,
  type MediaReceipts,
  mediaRoom,
  type MediaStore,
  type Model,
  ModelError,
  receivedMedia,
  recoveredMedia,
  type Reply,
  type Request,
  submitted,
  type Usage,
} from '@yaks/model'
import { Stalled, stallMs, watchedBody } from '@yaks/model/stall'
import {
  audioPrice,
  music,
  musicInput,
  musicQuote,
  pricedAudio,
} from './audio.ts'
export {
  audioPrice,
  audioSeconds,
  music,
  musicQuote,
  pricedAudio,
} from './audio.ts'

/** The part of the `AI` binding this package calls. */
export type Binding = Catalogue & {
  /** The binding fetch door returns upstream status/body without parsing. */
  fetch?: typeof fetch
  run(
    model: string,
    input: unknown,
    options?: {
      extraHeaders?: Record<string, string>
      gateway?: { id: string }
      returnRawResponse?: boolean
    },
  ): Promise<unknown>
}

/** Partner ids need an explicit gateway; native @cf/ ids stay direct.
 * https://developers.cloudflare.com/ai-gateway/usage/worker-binding-methods/
 */
export let routing = (
  model: string,
  options?: Parameters<Binding['run']>[2],
  gateway = 'default',
): Parameters<Binding['run']>[2] =>
  model.startsWith('@') ? options : {
    ...options,
    gateway: options?.gateway ?? { id: gateway },
  }

// A call as a chat model is sent it: OpenAI's shape, which the catalog's
// chat models validate (GLM refuses a flat `{name, arguments}`).
type Call = {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

// One chat message, as the binding takes it.
type Message = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | (
    | { type: 'text'; text: string }
    | { type: 'image_url'; image_url: { url: string } }
  )[]
  tool_calls?: Call[]
  name?: string
  tool_call_id?: string
}

// A field of a value from outside, which may not be an object at all.
let at = (v: unknown, ...path: (string | number)[]): unknown =>
  path.reduce<unknown>(
    (o, k) => o && typeof o == 'object' ? Reflect.get(o, k) : undefined,
    v,
  )

let str = (v: unknown) => typeof v == 'string' ? v : ''

let count = (v: unknown) => typeof v == 'number' && v >= 0 ? v : undefined

let imageUrl = (image: Extract<Item, { kind: 'image' }>): string =>
  `data:${image.mediaType};base64,${toBase64(image.bytes)}`

/**
 * What a model said, out of the envelope AI Gateway puts a third-party
 * model's answer in (`{state, result}`; `gatewayMetadata` is optional); a
 * model Workers AI runs itself answers bare.
 *
 * ```ts
 * import { said } from '@yaks/workers-ai'
 * import { assertEquals } from '@std/assert'
 *
 * let answer = { answers: {}, usage: { input_tokens: 373, output_tokens: 38 } }
 * assertEquals(said({
 *   state: 'Completed',
 *   result: answer,
 *   gatewayMetadata: { keySource: 'Unified' },
 * }), answer)
 * assertEquals(said({ state: 'Completed', result: answer }), answer)
 * assertEquals(said({ result: answer, gatewayMetadata: {} }), answer)
 * assertEquals(said({ response: 'hi' }), { response: 'hi' })
 * ```
 */
export let said = (answer: unknown): unknown =>
  at(answer, 'result') != undefined &&
    (at(answer, 'state') == 'Completed' ||
      at(answer, 'gatewayMetadata') != undefined)
    ? at(answer, 'result')
    : answer

// A request as chat messages. A call joins the assistant turn it follows,
// since a chat model reads its tool calls as part of what it said, and a
// result names the tool whose call it answers.
let messages = (req: Request): Message[] => {
  let out: Message[] = req.instructions
    ? [{ role: 'system', content: req.instructions }]
    : []
  let names = new Map<string, string>()
  for (let i of [...req.items, ...req.turnContext ?? []]) {
    let last = out.at(-1)
    if (i.kind == 'image') {
      out.push({
        role: 'user',
        content: [
          { type: 'text', text: i.label },
          {
            type: 'image_url',
            image_url: {
              url: imageUrl(i),
            },
          },
        ],
      })
    } else if (i.kind == 'document') {
      throw new ModelError(
        'document',
        'Workers AI models are sent no documents',
      )
    } else if (i.kind == 'instruction') {
      out.push({ role: 'system', content: i.text })
    } else if (i.kind == 'user') out.push({ role: 'user', content: i.text })
    else if (i.kind == 'assistant') {
      out.push({ role: 'assistant', content: i.text })
    } else if (i.kind == 'call') {
      names.set(i.id, i.name)
      let call: Call = {
        id: i.id,
        type: 'function',
        function: { name: i.name, arguments: i.args },
      }
      if (last?.role == 'assistant') {
        last.tool_calls = [...last.tool_calls ?? [], call]
      } else out.push({ role: 'assistant', content: '', tool_calls: [call] })
    } else {
      let name = names.get(i.id)
      out.push({
        role: 'tool',
        ...name ? { name } : {},
        tool_call_id: i.id,
        content: i.output,
      })
    }
  }
  return out
}

// The tool calls off an answer. The binding's own shape is a flat
// `{name, arguments}` with no id, OpenAI's is `{id, function: {name,
// arguments}}`, and arguments may arrive parsed. A call with no id is given
// one from the reply's, since a result finds its call by id.
let calls = (raw: unknown, reply: string): Item[] =>
  (Array.isArray(raw) ? raw : []).map((c, i) => {
    let fn = at(c, 'function') ?? c
    let args = at(fn, 'arguments')
    return {
      kind: 'call',
      id: str(at(c, 'id')) || `${reply}-${i + 1}`,
      name: str(at(fn, 'name')),
      args: typeof args == 'string' ? args : JSON.stringify(args ?? {}),
    }
  })

/**
 * The counts an answer from the binding reports, read off the whole answer: a
 * chat model's `prompt_tokens` and `completion_tokens`, or the `input_tokens`
 * and `output_tokens` a structured model says. One it leaves out is unknown,
 * not zero.
 *
 * ```ts
 * import { usageOf } from '@yaks/workers-ai'
 * import { assertEquals } from '@std/assert'
 *
 * assertEquals(
 *   usageOf({ usage: { input_tokens: 380, output_tokens: 45 } }),
 *   { input_tokens: 380, output_tokens: 45 },
 * )
 * ```
 */
export let usageOf = (answer: unknown): Usage => {
  let raw = at(said(answer), 'usage')
  let counts: [keyof Usage, number | undefined][] = [
    [
      'input_tokens',
      count(at(raw, 'prompt_tokens') ?? at(raw, 'input_tokens')),
    ],
    [
      'output_tokens',
      count(at(raw, 'completion_tokens') ?? at(raw, 'output_tokens')),
    ],
    ['total_tokens', count(at(raw, 'total_tokens'))],
    [
      'cached_tokens',
      count(
        at(raw, 'cached_tokens') ??
          at(raw, 'input_tokens_details', 'cached_tokens') ??
          at(raw, 'prompt_tokens_details', 'cached_tokens'),
      ),
    ],
  ]
  return Object.fromEntries(counts.filter(([, n]) => n != undefined))
}

let num = (v: unknown) => typeof v == 'number' ? v : undefined

let TYPES = ['noul', 'choice', 'score'] as const

// One answer as the model gave it: the fields a question's type calls for, and
// nothing else.
let answer = (raw: unknown): Answer => {
  let type = TYPES.find((t) => t == at(raw, 'type'))
  let choice = at(raw, 'choice')
  let odds = at(raw, 'probabilities')
  let fields: Answer = {
    type,
    noul: num(at(raw, 'noul')),
    choice: typeof choice == 'string' ? choice : undefined,
    score: num(at(raw, 'score')),
    confidence: num(at(raw, 'confidence')),
    probabilities: odds && typeof odds == 'object' && !Array.isArray(odds)
      ? odds as Record<string, number>
      : undefined,
  }
  return Object.fromEntries(
    Object.entries(fields).filter(([, v]) => v !== undefined),
  )
}

// The answers off a structured model's reply, by question. A model that takes
// no questions refuses the request at the binding, so a reply without them is
// one this package cannot read: a defect, never a refusal to expect.
let answers = (out: unknown, model: string): Record<string, Answer> => {
  let raw = at(out, 'answers')
  if (!raw || typeof raw != 'object' || Array.isArray(raw)) {
    throw new Error(
      `${model} answered typed questions with no answers to read: ${
        JSON.stringify(out).slice(0, 200)
      }`,
    )
  }
  return Object.fromEntries(
    Object.entries(raw).map(([name, a]) => [name, answer(a)]),
  )
}

// How the binding says the account's prepaid credits, which a partner model
// is paid from, are spent: a ceiling, which asking again meets too.
let spent = (e: unknown) => /insufficient .*credits/i.test(message(e))

// How the binding says a model waits on its license being accepted for the
// account (5016, a Llama vision model's): not offered here until someone
// accepts it, which is the account holder's act, never a caller's.
let unlicensed = (e: unknown) => /^5016:/.test(message(e))

// How the binding says it has no model by the name asked: one it never had
// (5007), or one Cloudflare retired (5028, "was deprecated").
let missing = (e: unknown) => /^(5007|5028):/.test(message(e))

let overflow = (e: unknown) =>
  /^(?:AiError:\s*)?3030:|input too big/i.test(message(e))

/**
 * Whether the binding refused the input it was asked with: it fits none of
 * the model's schemas (5006), carries data of a type the model takes none of
 * (5004), is too large (3006), or names a LoRA the model cannot run (5005).
 * {@link failure} passes these on, since an input built here is a defect; a
 * door that passes its caller's input through whole answers them as the
 * caller's.
 *
 * ```ts
 * import { unfit } from '@yaks/workers-ai'
 * import { assertEquals } from '@std/assert'
 *
 * assertEquals(unfit(new Error("5006: Error: oneOf at '/' not met")), true)
 * assertEquals(unfit(new Error('3040: Capacity temporarily exceeded')), false)
 * ```
 */
export let unfit = (e: unknown): boolean =>
  overflow(e) || /^(5006|5004|3006|5005):/.test(message(e))

// What the binding is asked: a chat, or a structured model's questions about
// the same conversation.
let input = (req: Request) =>
  req.questions
    ? {
      state: messages({
        ...req,
        items: req.items.filter((i) => i.kind != 'image'),
      }),
      questions: req.questions,
      ...req.items.some((i) => i.kind == 'image')
        ? { images: req.items.filter((i) => i.kind == 'image').map(imageUrl) }
        : {},
    }
    : {
      messages: messages(req),
      ...req.tools.length
        ? {
          tools: [...req.tools].sort((a, b) =>
            a.name < b.name ? -1 : a.name > b.name ? 1 : 0
          ).map((f) => ({ type: 'function', function: f })),
        }
        : {},
      ...req.tokens ? { max_tokens: req.tokens } : {},
      ...req.effort ? { reasoning_effort: req.effort } : {},
    }

// Gateway errors keep the useful validation reason outside Error.message.
// Retain it on the same error, so host trackers storing message/stack see it.
let detailed = (e: unknown): unknown => {
  let errors = at(e, 'errors')
  if (!(e instanceof Error) || !Array.isArray(errors) || !errors.length) {
    return e
  }
  let detail = JSON.stringify(errors)
  if (e.message.includes(detail)) return e
  let stack = e.stack
  e.message += `: ${detail}`
  if (stack) e.stack = stack.replace(/^[^\n]*/, `${e.name}: ${e.message}`)
  return e
}

/**
 * What the binding threw, said the way a model's failure is said here: a rate
 * limit, a capacity refusal (3040) or a request the model timed out on (3046)
 * is a {@link ModelError} coded `busy` that
 * may pass if asked again (`retry`), credits the account has spent
 * one coded `limit`, a model whose license the account has not accepted or a
 * name the binding has no model by (never had, or retired) one coded `model`,
 * an input beyond its window (3030) one coded `context_length_exceeded`,
 * and a `ModelError` the
 * binding throws itself (one that
 * meters it, say) or anything else is passed on as it was thrown. For a host
 * that calls the binding without {@link workersAi}.
 */
export let failure = (e: unknown): unknown => {
  let why = meant(e)
  // A failure its call counted stays counted in the words it is said here.
  return why !== e && at(e, 'counted') === true
    ? Object.assign(why as Error, { counted: true })
    : why
}
let meant = (e: unknown): unknown =>
  e instanceof ModelError
    ? e
    : overflow(e)
    ? new ModelError('context_length_exceeded', message(e))
    : busy(e)
    ? new ModelError('busy', message(e), {})
    : spent(e)
    ? new ModelError('limit', message(e))
    : unlicensed(e)
    ? new ModelError(
      'model',
      'This model is not offered here: its license has not been accepted ' +
        'for this account. Ask another model.',
    )
    : missing(e)
    ? new ModelError('model', message(e))
    : detailed(e)

// workerd's _parseError drops the upstream body when internalCode exists.
// Music asks for the raw response so provider validation survives reporting.
let decoded = async (out: unknown): Promise<unknown> => {
  if (!(out instanceof Response)) return out
  if (out.ok) {
    return out.headers.get('content-type')?.includes('application/json')
      ? out.json()
      : out.body
  }
  let body = await out.text()
  let e = new Error(`Workers AI HTTP ${out.status}: ${body}`)
  try {
    let name = at(JSON.parse(body), 'name')
    if (typeof name == 'string') e.name = name
  } catch { /* A non-JSON upstream body is still the failure's evidence. */ }
  throw failure(e)
}

// Same version-3 envelope as workerd's ai-api.ts #generateFetch. Binding
// fetch keeps the raw response even where run ignores returnRawResponse.
// https://github.com/cloudflare/workerd/blob/main/src/cloudflare/internal/ai-api.ts
let raw = (
  ai: Binding,
  model: string,
  input: unknown,
  options: Parameters<Binding['run']>[2],
) => {
  if (!ai.fetch) return ai.run(model, input, options)
  let { extraHeaders, ...sent } = options ?? {}
  let route = sent.gateway?.id ? 'ai-gateway/run' : 'run'
  return ai.fetch(`https://workers-binding.ai/${route}?version=3`, {
    method: 'POST',
    headers: {
      ...extraHeaders,
      'content-type': 'application/json',
      'cf-consn-sdk-version': '2.0.0',
      'cf-consn-model-id': model,
    },
    body: JSON.stringify({ inputs: input, options: sent }),
  })
}

/** A tool call a stream gave in pieces, joined. */
export type StreamedCall = {
  id?: string
  type?: string
  function: { name: string; arguments: string }
}

/** A streamed answer, in the shape a whole OpenAI-style answer has. */
export type Streamed = {
  id: string
  choices: {
    message: { content: string; tool_calls?: StreamedCall[] }
    finish_reason?: string
  }[]
  usage: unknown
}

/**
 * A streamed answer (`stream: true`) read as its server-sent events, into the
 * object a whole answer is: each chunk's output text is told as it arrives
 * (`onText`; never its reasoning), tool calls are joined by their index, the
 * reason the last choice gives for stopping is the answer's `finish_reason`,
 * and the closing summary's usage, which counts the whole request, is the
 * answer's. A withdrawn request stops reading.
 *
 * ```ts
 * import { streamed } from '@yaks/workers-ai'
 * import { assertEquals } from '@std/assert'
 *
 * let events = [
 *   { choices: [{ delta: { reasoning: 'hm' } }] },
 *   { choices: [{ delta: { content: 'Hel' } }] },
 *   { choices: [{ delta: { content: 'lo' } }] },
 *   { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c', function: { name: 'f', arguments: '{"a"' } }] } }] },
 *   { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ':1}' } }] } }] },
 *   { response: '', usage: { prompt_tokens: 9, completion_tokens: 4 } },
 * ].map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n'
 * let told: string[] = []
 * let out = await streamed(new Response(events).body!, {
 *   model: 'm', items: [], tools: [], onText: (d) => told.push(d.text),
 * })
 * assertEquals(told, ['Hel', 'lo'])
 * assertEquals(out.choices[0].message.content, 'Hello')
 * assertEquals(out.choices[0].message.tool_calls![0].function.arguments, '{"a":1}')
 * assertEquals(out.usage, { prompt_tokens: 9, completion_tokens: 4 })
 * ```
 */
export let streamed = async (
  body: ReadableStream<Uint8Array>,
  req: Request,
): Promise<Streamed> => {
  let text = '', id = '', finish = '', usage: unknown, last: unknown
  let tools: StreamedCall[] = []
  let take = (chunk: unknown) => {
    id ||= str(at(chunk, 'id'))
    finish = str(at(chunk, 'choices', 0, 'finish_reason')) || finish
    let delta = at(chunk, 'choices', 0, 'delta')
    let piece = str(at(delta, 'content') ?? at(chunk, 'response'))
    let said = at(delta, 'tool_calls') ?? at(chunk, 'tool_calls')
    let thought = at(delta, 'reasoning') ?? at(delta, 'reasoning_content')
    if (piece || thought || Array.isArray(said) && said.length) began(req)
    if (piece) {
      text += piece
      req.onText?.({ index: 0, text: piece })
    }
    for (let c of Array.isArray(said) ? said : []) {
      let fn = at(c, 'function') ?? c
      let args = at(fn, 'arguments')
      let index = count(at(c, 'index')) ?? tools.length
      let call = tools[index] ??= { function: { name: '', arguments: '' } }
      call.id ||= str(at(c, 'id')) || undefined
      call.type ||= str(at(c, 'type')) || undefined
      call.function.name ||= str(at(fn, 'name'))
      call.function.arguments += typeof args == 'string'
        ? args
        : args == null
        ? ''
        : JSON.stringify(args)
    }
    let used = at(chunk, 'usage')
    if (used) last = used
    // The summary has no choices: what the whole request used.
    if (used && !at(chunk, 'choices')) usage = used
  }
  // A stream that goes quiet fails as stalled rather than waiting for ever.
  let reader = watchedBody(body, stallMs(req)).getReader()
  let words = new TextDecoder()
  let stop = () => void reader.cancel().catch(() => {})
  req.signal?.addEventListener('abort', stop, { once: true })
  let held = ''
  try {
    for (;;) {
      let { value, done } = await reader.read().catch((error) => {
        if (!(error instanceof Stalled)) throw error
        throw new ModelError(
          'stalled',
          `Workers AI stream stalled — ${error.message}`,
          {},
        )
      })
      if (done) break
      held += words.decode(value, { stream: true })
      let lines = held.split('\n')
      held = lines.pop()!
      for (let line of lines) {
        let data = line.startsWith('data:') ? line.slice(5).trim() : ''
        if (data && data != '[DONE]') take(JSON.parse(data))
      }
    }
  } finally {
    req.signal?.removeEventListener('abort', stop)
  }
  req.signal?.throwIfAborted()
  return {
    id,
    choices: [{
      message: {
        content: text,
        ...tools.length ? { tool_calls: tools.filter(Boolean) } : {},
      },
      ...finish ? { finish_reason: finish } : {},
    }],
    usage: usage ?? last,
  }
}

/**
 * The name a model is asked for under: its successor where Workers AI retired
 * it, so a caller that still names a retired model keeps being answered.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let current = successor({ '@cf/a/old': '@cf/b/new' })
 * equal([current('@cf/a/old'), current('@cf/c/kept')], ['@cf/b/new', '@cf/c/kept'])
 * ```
 */
export let successor =
  (successors: Record<string, string> = {}) => (model: string): string =>
    Object.hasOwn(successors, model) ? successors[model] : model

/**
 * A model over the binding, failing as {@link failure} says. Music output
 * needs artifact storage and returns its measured/priced dollar cost.
 */
export let workersAi = (
  ai: Binding,
  options: {
    media?: MediaStore
    fetch?: typeof fetch
    gateway?: string
    receipts?: MediaReceipts
    /** who may share a read under way (@yaks/model `Lent.scope`) */
    scope?: Scope
    /** hears how each call fares (@yaks/model `Lent.observe`) */
    observe?: Observe
    /** the clock a read's pauses pass on (@yaks/model `Lent.clock`) */
    clock?: Clock
    /** each retired model's name, and the model that answers for it */
    successors?: Record<string, string>
  } = {},
): {
  list: () => Promise<Published[]>
  info: (name: string) => Promise<Published>
} & Model => {
  let current = successor(options.successors)
  let { observe } = options
  let reading = { scope: options.scope, clock: options.clock, observe }
  let deliver = async (receipt: MediaReceipt): Promise<Reply> => {
    let audio = await pricedAudio(
      receipt.model,
      receipt.input,
      receipt.response,
      {
        fetch: options.fetch,
        maxBytes: options.media?.maxBytes,
        observe,
      },
    )
    let artifact
    try {
      artifact = await generatedBytes(
        audio.bytes,
        audio.mediaType,
        receipt.id + ':audio',
        options.media,
      )
    } catch (error) {
      if (error instanceof ModelError && error.code != 'media_storage') {
        throw error
      }
      throw new ModelError(
        'media_storage',
        'Music storage failed; recover the original call',
        undefined,
        undefined,
        { cause: error },
      )
    }
    return {
      id: receipt.id,
      model: receipt.model,
      items: [],
      artifacts: [artifact],
      cost: receipt.cost ?? audio.cost,
      costReported: receipt.costReported ?? false,
    }
  }
  return Object.assign(async (asked: Request) => {
    let req = { ...asked, model: current(asked.model) }
    req.signal?.throwIfAborted()
    if (music(req.model) && !options.media) {
      throw new ModelError('media_storage', 'Music requires artifact storage')
    }
    if (
      music(req.model) && req.call &&
      await options.receipts?.read(req.call)
    ) {
      throw new ModelError(
        'media_recovery',
        'This call already generated media; use recovery instead',
      )
    }
    // A native model's text is told as it is written, to whoever listens.
    let streams = !!req.onText && !req.questions && !music(req.model) &&
      req.model.startsWith('@cf/')
    let sent = music(req.model)
      ? musicInput(req)
      : { ...input(req), ...streams ? { stream: true } : {} }
    if (music(req.model)) await mediaRoom(options.media)
    await submitted(req)
    let run = music(req.model) ? raw.bind(null, ai) : ai.run.bind(ai)
    let { response, out } = await call(
      {
        ...running(req.model),
        stream: streams,
        // A caller who withdrew is no failure of the service.
        transient: (failed) => !req.signal?.aborted && transient(failed),
      },
      async () => {
        let response = await decoded(
          await run(
            req.model,
            sent,
            routing(
              req.model,
              music(req.model) || req.conversation
                ? {
                  ...music(req.model) ? { returnRawResponse: true } : {},
                  ...req.conversation
                    ? {
                      extraHeaders: { 'x-session-affinity': req.conversation },
                    }
                    : {},
                }
                : undefined,
              options.gateway,
            ),
          ).catch((e) => {
            throw failure(e)
          }),
        )
        if (response instanceof ReadableStream) {
          return { response, out: await streamed(response, req) as unknown }
        }
        began(req)
        return { response, out: said(response) }
      },
      { observe },
    ).catch((e) => {
      throw original(e)
    })
    let id = str(at(out, 'id')) || crypto.randomUUID()
    if (music(req.model)) {
      let reported = count(at(response, 'gatewayMetadata', 'cost')) ??
        count(at(out, 'cost'))
      let fixed = req.model == 'minimax/music-2.6'
        ? audioPrice(req.model, sent, 0)
        : undefined
      let receipt: MediaReceipt = {
        call: req.call ?? id,
        id,
        model: req.model,
        input: sent,
        response: out,
        cost: reported ?? fixed,
        costReported: reported != null,
      }
      await receivedMedia(req, receipt, options.receipts)
      req.signal?.throwIfAborted()
      let reply = await deliver(receipt)
      await options.receipts?.save({ ...receipt, reply })
      return reply
    }
    req.signal?.throwIfAborted()
    let u = usageOf(out)
    let counted = Object.keys(u).length ? { usage: u } : {}
    if (req.questions) {
      return {
        id,
        model: req.model,
        items: [],
        answers: answers(out, req.model),
        ...counted,
      }
    }
    // Some models in the catalog answer the binding's own shape and some
    // answer OpenAI's; both are read, so a change of model is a change of id.
    let chat = at(out, 'choices', 0, 'message')
    let text = String(at(out, 'response') ?? at(chat, 'content') ?? '')
    if (text && !(response instanceof ReadableStream)) {
      req.onText?.({ index: 0, text })
    }
    let words: Item[] = text ? [{ kind: 'assistant', text }] : []
    // An OpenAI-shaped answer stopped at `max_tokens`, its reasoning counted,
    // finishes for `length` (@yaks/model `Reply.cut`).
    let cut = at(out, 'choices', 0, 'finish_reason') == 'length'
    return {
      id,
      model: req.model,
      items: [
        ...words,
        ...calls(at(out, 'tool_calls') ?? at(chat, 'tool_calls'), id),
      ],
      ...cut ? { cut } : {},
      ...counted,
    }
  }, {
    recover: (call: string) => recoveredMedia(call, options.receipts, deliver),
    list: () => listing(ai, options.fetch, reading),
    info: (name: string) =>
      offered(
        current(name),
        ai,
        (model) => modelInfo(model, options.fetch, reading),
        reading,
      ),
    reads: (name: string) =>
      offered(
        current(name),
        ai,
        (model) => nativeReads(model, options.fetch, reading),
        reading,
      ),
    quote: (req: Request, remaining: number) =>
      music(current(req.model))
        ? musicQuote(current(req.model), req.input ?? {}, remaining)
        : undefined,
  })
}
