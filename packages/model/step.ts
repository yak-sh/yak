/**
 * One model step across two hosts. A step is one call of a `Model`: a request
 * in, a reply out. Here one host forwards the step and another answers it
 * from its own providers, which is how a provider comes to be a machine
 * (`provider{transport: 'machine', machine}`).
 *
 * The serving host mounts {@link answering} at {@link PATH} over whichever of
 * its providers it lends (`serving`, @yaks/model). The calling host builds a
 * `Model` with {@link forwarding} over whatever `fetch` reaches that host, or
 * one for each provider row a machine serves with {@link forwarded}.
 *
 * ```ts
 * import { answering, forwarding } from '@yaks/model/step'
 * import { equal } from '@yaks/testing'
 *
 * let answer = answering((req) =>
 *   Promise.resolve({
 *     id: 'r1',
 *     model: req.model,
 *     items: [{ kind: 'assistant', text: 'Hello' }],
 *   }), console.error)
 * let model = forwarding({ fetch: (at, init) => answer(new Request(at, init)) })
 * let reply = await model({ model: 'example', items: [], tools: [] })
 * equal(reply.items, [{ kind: 'assistant', text: 'Hello' }])
 * ```
 *
 * On the wire the step is a POST of the request as JSON (`frozenRequest`),
 * answered with server-sent events: `{first}` when the reply's first output
 * arrived, `{text}` for each `TextDelta`, then one `{reply}` or `{error}`. A
 * step that is quiet sends a comment every {@link BEAT} milliseconds, so the
 * caller's stall timeout measures the link between the hosts, and the serving
 * host's own measures its provider.
 *
 * @module
 */

import { backoff, type Clock, sleep, system } from '@yaks/fp'
import { counted } from '@yaks/fp/census'
import type { Comp, Eid, Graph } from '@yaks/graph'
import {
  type FrozenModelRequest,
  frozenText,
  thawedRequest,
} from './inference.ts'
import {
  type Item,
  type Model,
  ModelError,
  type Reply,
  type Request as Step,
  type TextDelta,
} from './mod.ts'
import type { Lent } from './provider.ts'
import { jsonFrames } from './sse.ts'
import { Stalled, stallMs, watched } from './stall.ts'
import { began, submitted } from './submission.ts'

// The steps this process has sent and not heard the end of, for a census of it
// (@yaks/fp/census): each holds its whole request as text until its reply ends.
let sends = new Set<{ chars: number }>()
counted('model sends', sends, sends, (held) => ({
  sends: held.size,
  chars: [...held].reduce((sum, { chars }) => sum + chars, 0),
}))

/** Where a serving host answers a step. */
export const PATH = '/model/step'

/** Where a serving host says which of its accounts a step is to be asked on
 * ({@link accounting}), or why none has room. */
export const ACCOUNT = '/model/account'

/** What a host asks before a step: the `using` it would ask with (a model by
 * eid, or a `grade` and `work`), and whether the step goes on with a turn. */
export type AccountAsked = { using: Comp; continuing?: boolean }

/** What the serving host answers: the `using` to ask and record, the
 * account's directory, sent back as the step's `account`, and the names the
 * asking host's rows take. `spent` where no account has room. */
export type AccountGiven = {
  using?: Comp
  home?: string
  spent?: string
  over?: { account: string; points: number; left?: number }
  provider?: string
  model?: { name: string; grade?: string; context?: number }
}

/** The serving host's end of {@link ACCOUNT}: a web handler that answers with
 * what `choose` does. A `ModelError` is told as why there is no account;
 * anything else is this host's bug, handed to `report`. */
export let accounting = (
  choose: (asked: AccountAsked) => Promise<AccountGiven>,
  report: (error: unknown) => void,
): (request: Request) => Promise<Response> =>
async (request) => {
  let asked = await request.json().catch(() => null) as AccountAsked | null
  if (!asked?.using || typeof asked.using != 'object') {
    return Response.json({ error: 'name what to ask, as using' }, {
      status: 400,
    })
  }
  try {
    return Response.json(await choose(asked))
  } catch (error) {
    if (error instanceof ModelError) {
      return Response.json({ spent: error.message })
    }
    report(error)
    return Response.json({ error: 'the serving host failed' }, { status: 500 })
  }
}

/**
 * The calling host's end of {@link ACCOUNT}: asks the host `fetch` reaches. One
 * that does not answer fails as `unreachable`.
 *
 * ```ts
 * import { accounting, accountFrom } from '@yaks/model/step'
 * import { equal } from '@yaks/testing'
 *
 * let answer = accounting(
 *   ({ using }) => Promise.resolve({ using: { ...using, account: 'a' } }),
 *   console.error,
 * )
 * let given = await accountFrom(
 *   (at, init) => answer(new Request(at, init)),
 *   { using: { grade: 'strong' } },
 * )
 * equal(given, { using: { grade: 'strong', account: 'a' } })
 * ```
 */
export let accountFrom = async (
  fetch: Lent['fetch'],
  asked: AccountAsked,
): Promise<AccountGiven> => {
  let failed = (why: string) => new ModelError('unreachable', why, {})
  let response: Response
  try {
    response = await fetch('http://machine' + ACCOUNT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(asked),
      signal: AbortSignal.timeout(30_000),
    })
    if (response.ok) return await response.json()
  } catch (error) {
    throw failed((error as Error)?.message ?? String(error))
  }
  await response.body?.cancel()
  throw failed(`the serving host answered ${response.status}`)
}

/** Where a serving host answers a step with a whole turn of a conversation
 * it carries on itself (@yaks/harness/turns): what was said before and the
 * step's newest words go in ({@link turnWords}), and its own agent's reply
 * comes back, on the same wire as a step. */
export const TURN = '/operator/turn'

// The items of a person's newest words: what they wrote, and their files.
let SAID: Item['kind'][] = ['user', 'image', 'document']

/**
 * A turn's items as what was said before it (`earlier`, through the
 * conversation's last reply, call or result) and its newest words (`words`,
 * the user items after it and the images and documents that came with them),
 * the same at both ends of {@link TURN}.
 *
 * ```ts
 * import { turnWords } from '@yaks/model/step'
 * import { equal } from '@yaks/testing'
 * equal(turnWords([
 *   { kind: 'user', text: 'Hi' },
 *   { kind: 'assistant', text: 'Hello' },
 *   { kind: 'user', text: 'What is this?' },
 *   { kind: 'image', bytes: new Uint8Array(), mediaType: 'image/png', label: 'Photo.png' },
 *   { kind: 'instruction', text: 'Skills: …' },
 * ]), {
 *   earlier: [{ kind: 'user', text: 'Hi' }, { kind: 'assistant', text: 'Hello' }],
 *   words: [
 *     { kind: 'user', text: 'What is this?' },
 *     { kind: 'image', bytes: new Uint8Array(), mediaType: 'image/png', label: 'Photo.png' },
 *   ],
 * })
 * ```
 */
export let turnWords = (items: Item[]): { earlier: Item[]; words: Item[] } => {
  let last = items.findLastIndex((i) =>
    i.kind == 'assistant' || i.kind == 'call' || i.kind == 'result'
  )
  return {
    earlier: items.slice(0, last + 1),
    words: items.slice(last + 1).filter((i) => SAID.includes(i.kind)),
  }
}

/** Milliseconds between the comments a quiet step sends. */
export const BEAT = 15_000

// What crosses: the request without its callbacks, the account the serving
// host gave it ({@link ACCOUNT}), and its two timings.
type Asked =
  & FrozenModelRequest
  & Pick<Step, 'account' | 'cacheRetention' | 'stallTimeout'>

// One event of an answer's stream.
type Told =
  | { first: true }
  | { text: TextDelta }
  | { reply: Reply }
  | {
    error: Pick<
      ModelError,
      'code' | 'message' | 'retry' | 'response' | 'counted'
    >
  }

let asked = (body: unknown): body is Asked => {
  let b = body as Partial<Asked> | null
  return !!b && typeof b.model == 'string' && Array.isArray(b.items) &&
    Array.isArray(b.tools)
}

/**
 * The serving host's end: a web handler that answers one step from `serve`
 * and streams it as it arrives. The caller hanging up, or cancelling the
 * answer, aborts the step's `signal`. A `ModelError` reaches the caller as it
 * was thrown; anything else is this host's bug, handed to `report`, and the
 * caller is told only that the step failed here (a `ModelError` coded
 * `serving`). A body that is no model request is refused with a 400.
 */
export let answering = (
  serve: Model,
  report: (error: unknown) => void,
  clock: Clock = system,
): (request: Request) => Promise<Response> =>
async (request) => {
  let step: unknown = await request.json().catch(() => null)
  if (!asked(step)) {
    return Response.json(
      { error: 'a step is a model request as JSON' },
      { status: 400 },
    )
  }
  let stop = new AbortController()
  let hung = () => stop.abort(request.signal.reason)
  if (request.signal.aborted) hung()
  else request.signal.addEventListener('abort', hung, { once: true })
  let encoder = new TextEncoder()
  let open = true
  let rest = () => {}
  let end = () => {
    open = false
    rest()
    request.signal.removeEventListener('abort', hung)
  }
  let body = new ReadableStream<Uint8Array>({
    start(out) {
      let put = (chunk: string) => {
        if (open) out.enqueue(encoder.encode(chunk))
      }
      let tell = (event: Told) => put(`data: ${JSON.stringify(event)}\n\n`)
      let beat = () => {
        rest = clock.after(BEAT, () => {
          put(':\n\n')
          beat()
        })
      }
      beat()
      Promise.resolve().then(async () =>
        serve({
          ...await thawedRequest(step),
          signal: stop.signal,
          onFirst: () => tell({ first: true }),
          onText: (text) => tell({ text }),
        })
      ).then((reply) => tell({ reply }), (error) => {
        // A stopped step has nobody to tell.
        if (stop.signal.aborted) return
        if (error instanceof ModelError) {
          let { code, message, retry, response, counted } = error
          return tell({ error: { code, message, retry, response, counted } })
        }
        report(error)
        tell({
          error: {
            code: 'serving',
            message: `the serving host failed (${(error as Error)?.name})`,
          },
        })
      }).finally(() => {
        if (open) out.close()
        end()
      })
    },
    cancel(reason) {
      end()
      stop.abort(reason)
    },
  })
  return new Response(body, {
    headers: {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
    },
  })
}

// A machine that did not answer, or stopped answering, is `unreachable`; one
// that went quiet is `stalled`. Either may pass, so the caller may ask again
// or ask another provider.
let fault = (kind: string, message: string) =>
  new ModelError(kind == 'transport' ? 'unreachable' : kind, message, {})

/**
 * The calling host's end: a model that sends each step to the host `fetch`
 * reaches, at `path` ({@link PATH} by default) under `base`, and answers with its reply: text as
 * it streams, the `usage` the serving provider counted, and no `cost`, since
 * what the step cost the serving host is not what it costs this one. The
 * request's `signal` stops the step on both hosts.
 *
 * A step asking for anything but text is refused (`modalities`): generated
 * media would stay in the serving host's store. A host that does not answer
 * fails as `unreachable` and one that goes quiet as `stalled`, both of which
 * may pass.
 *
 * An answer can be cut before its reply, as when the serving host restarts.
 * Where that host knows a step by its `call`, so that one asked again waits
 * for the same reply ({@link TURN}), `again` says how many times a cut step is
 * asked again: at once, since a restarted host is often already back, then
 * after a growing wait. A step that has sent text, or that the host itself
 * failed, is not asked again.
 */
export let forwarding = (
  lent: Pick<Lent, 'fetch'>,
  options: { base?: string; path?: string; clock?: Clock; again?: number } = {},
): Model =>
async (req) => {
  if (req.modalities?.some((m) => m != 'text')) {
    throw new ModelError(
      'modalities',
      'A step another machine serves writes text only',
    )
  }
  req.signal?.throwIfAborted()
  let { account, cacheRetention, stallTimeout } = req
  // Its text alone: a parsed copy beside it would stand until the reply ends.
  let sent = frozenText(req, {
    more: { account, cacheRetention, stallTimeout },
  })
  let ask = watched(lent.fetch, stallMs(req), options.clock)
  await submitted(req)
  // Whether an answer was cut, and whether this step may still be asked again.
  let cut = false, open = !!req.call
  let exchange = async (): Promise<Reply> => {
    let at = (options.base ?? 'http://machine') + (options.path ?? PATH)
    let response = await ask(at, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
      },
      body: sent,
      signal: req.signal,
    }).catch((error) => {
      throw error instanceof Stalled
        ? fault('stalled', `stalled — ${error.message}`)
        : fault('transport', (error as Error)?.message ?? String(error))
    })
    if (!response.ok || !response.body) {
      let body = await response.text().catch(() => '')
      throw new ModelError(
        'unreachable',
        `the serving host answered ${response.status}`,
        response.status >= 500 ? {} : undefined,
        { body },
      )
    }
    cut = true
    for await (let told of jsonFrames(response.body, fault)) {
      let event = told as Told
      // A failure is no output: a step that failed before any is one its
      // caller may still ask of another provider.
      if ('error' in event) {
        let { code, message, retry, response, counted } = event.error
        open = false
        throw Object.assign(
          new ModelError(code, message, retry, response),
          counted ? { counted } : {},
        )
      }
      began(req)
      if ('text' in event) {
        open = false
        req.onText?.(event.text)
      }
      if ('reply' in event) {
        let { cost: _cost, costReported: _reported, ...reply } = event.reply
        return reply
      }
    }
    throw fault('transport', 'the step ended before its reply')
  }
  let sending = { chars: sent.length }
  sends.add(sending)
  try {
    for (let tries = 0;; tries++) {
      try {
        return await exchange()
      } catch (error) {
        // A stop the caller asked for is thrown on as it came, however the
        // stopped exchange happened to end.
        req.signal?.throwIfAborted()
        let passing = error instanceof ModelError &&
          error.code == 'unreachable' && error.retry
        if (!cut || !open || !passing || tries >= (options.again ?? 0)) {
          throw error
        }
        if (tries) await sleep(backoff(tries), req.signal, options.clock)
        req.signal?.throwIfAborted()
      }
    }
  } finally {
    sends.delete(sending)
  }
}

/**
 * The providers `g`'s rows say a machine serves
 * (`provider{transport: 'machine', machine}`), keyed by `provider.name`, each
 * forwarding its steps through the `fetch` that `reach` gives for its machine.
 * A row naming no machine, or a machine `reach` has no `fetch` for, is served
 * by nobody and left out.
 */
export let forwarded = async (
  g: Pick<Graph, 'read'>,
  reach: (machine: Eid) => typeof fetch | undefined,
): Promise<Record<string, Model>> => {
  let rows = await g.read('.provider.transport=machine')
  let served: Record<string, Model> = {}
  for (let row of rows) {
    let { name, machine } = row.provider as Comp
    let fetch = typeof machine == 'string' ? reach(machine) : undefined
    if (typeof name == 'string' && fetch) served[name] = forwarding({ fetch })
  }
  return served
}
