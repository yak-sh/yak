// Which deploy of this Worker an isolate runs, and whether a caller's is newer
// (T-123372, T-123489).
//
// Cloudflare leaves a busy Durable Object on the code it started with for up
// to its host's deadline (`code_update_strategy`: wrangler.toml for the kernel,
// packages/platform object-hosts.ts for the Store and Builder) and moves an
// idle one within seconds. Every request to an object carries the version its
// caller runs (door.ts `doorOf` for a store, `fetchOf` for the Wire and the
// Builder), so an object knows when a newer caller reaches it. An object
// answers that caller on the code it has and never restarts for it: under a
// deferred deploy a restarted object comes back on the code it had (seen
// 2026-11-05 on the directory, 22b6bcece; T-2011), so a restart moved
// nothing and cut every call in flight on the object, each of which met
// `Durable Object reset because a newer deploy reached it` until its
// caller's resends ran out (bug f27df94d2b). The Store host defers 5 seconds
// and a call is resent over at least 11 (@yaks/durable-object `backoff`), so
// the resends outlast the old code. Until it is gone a store behind its
// caller answers a refusal as a failure the caller sends again (`skewed`,
// T-140262): a store cannot tell a word its code lacks from a word nobody
// declares, and the newer code's answer is the one the call gets. A resend the
// newer code answers is the recovery working and reports nothing (T-2141). A
// store still behind after every resend is reported under the word it refused.
// A directory compiler refusal still unconfirmed by the caller stays a 503
// (`settled`, `behind`, door.ts `storeOf`).
//
// The version is the runtime's own (`CF_VERSION_METADATA`): a fresh id and
// upload time on every deploy, the same for the Worker and every object it
// binds. An isolate runs one version for its whole life, so the first
// invocation's is everyone's (defects-runtime.ts `entry`). Under `wrangler
// dev` and the test kernels there is none, and nothing is stamped or compared.

import type { Refusal as RefusalBody } from '@yaks/api/refuse'

/** A Worker version: the runtime's id for it and when it was uploaded. */
// The platform's release, as a person reads it: what a connector says it runs
// (`serverInfo.version`), what a feedback letter names, and the stand-in for
// Cloudflare's per-deploy id wherever the runtime gives none.
export let VERSION = '0.1.0'

export type Version = { id: string; at: string; worker?: string }

/** The binding's shape, as env.ts declares it. */
type Meta = { id?: string; timestamp?: string }

/** The headers a request to a store says its caller's version in. Not
 * `x-yak-version`, which is a page's own version (client.js, @yaks/serving/page-speaks). */
export let WORKER_VERSION = 'x-yak-worker-version'
export let WORKER_VERSION_AT = 'x-yak-worker-version-at'
let WORKER_NAME = 'x-yak-worker-name'

/**
 * The binding as a version, when it says enough to compare.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(versionOf({ id: 'b', timestamp: '2026-10-12T16:00:00Z' }), {
 *   id: 'b',
 *   at: '2026-10-12T16:00:00Z',
 * })
 * assertEquals(versionOf({ id: 'b' }), null)
 * assertEquals(versionOf(undefined), null)
 * ```
 */
export let versionOf = (meta?: Meta | null): Version | null =>
  meta?.id && meta.timestamp ? { id: meta.id, at: meta.timestamp } : null

let here: Version | null = null
let releaseOwner: string | undefined

/** Note the version this isolate runs, from the first invocation that says. */
export let learn = (
  meta?: Meta | null,
  worker?: string,
  owner?: string,
): void => {
  if (here) return
  let version = versionOf(meta)
  if (version) {
    here = { ...version, ...worker ? { worker } : {} }
    releaseOwner = owner
  }
}

/** The version this isolate runs, or null where the runtime names none. */
export let running = (): Version | null => here

/** Stamp a request to a store with the version its caller runs. A version a
 * request already carried is never kept: only the kernel says it. */
export let stamp = (
  headers: Headers,
  version: Version | null = running(),
): void => {
  headers.delete(WORKER_VERSION)
  headers.delete(WORKER_VERSION_AT)
  headers.delete(WORKER_NAME)
  if (!version) return
  headers.set(WORKER_VERSION, version.id)
  headers.set(WORKER_VERSION_AT, version.at)
  if (version.worker) headers.set(WORKER_NAME, version.worker)
}

/** The caller's version and Worker, as a request to a store says them. */
export let caller = (headers: Headers): Version | null => {
  let version = versionOf({
    id: headers.get(WORKER_VERSION) ?? undefined,
    timestamp: headers.get(WORKER_VERSION_AT) ?? undefined,
  })
  let worker = headers.get(WORKER_NAME)
  return version && worker ? { ...version, worker } : version
}

/**
 * Whether `theirs` is a later deploy than `mine`. A rollback deploys an older
 * version, which is never newer; neither is a version that cannot be read.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let a = { id: 'a', at: '2026-10-12T16:00:00Z' }
 * let b = { id: 'b', at: '2026-10-12T16:30:00Z' }
 * assertEquals(newer(b, a), true)
 * assertEquals(newer(a, b), false)
 * assertEquals(newer(a, a), false)
 * assertEquals(newer(b, null), false)
 * assertEquals(newer({ id: 'c', at: 'soon' }, a), false)
 * ```
 */
export let newer = (theirs: Version | null, mine: Version | null): boolean =>
  !!theirs && !!mine && theirs.id != mine.id &&
  Date.parse(theirs.at) > Date.parse(mine.at)

/** The slice of an object's state a restart needs. Each object declares its
 * own state; a stand-in that cannot restart leaves `abort` out. */
export type Restartable = { abort?(reason?: string): void }

let retiring = new WeakSet<object>()

/** An instance that requested its own restart, before storage reflects it. */
export let restarting = (state: object): boolean => retiring.has(state)

/** Start the object again on the spot: the runtime ends every request and
 * piece of work under way on this instance, `reason` their failure, and the
 * next one meets an incarnation holding nothing this one held. What fails on
 * the instance meanwhile is no defect (`restarting`). */
export let restart = (ctx: Restartable, reason: string): void => {
  if (!ctx.abort) return
  retiring.add(ctx)
  ctx.abort(reason)
}

let refusalOf = (answer: Response): Promise<Partial<RefusalBody> | null> =>
  answer.clone().json().catch(() => null) as Promise<
    Partial<RefusalBody> | null
  >

// Older write doors report an undeclared name as a plain Refused, and older
// readers say `unknown prop: .name` for a missing component.
let UNKNOWN =
  /^(?:no component called |unknown (?:prop: \.|property: |component:? ))([\w$-]+)/

/** Whether the older code names a compiler refusal or a missing route. */
export let refuses = (
  code: number,
  body: Partial<RefusalBody> | null,
): boolean => {
  let message = typeof body?.message == 'string' ? body.message : ''
  return code == 400 &&
      (body?.error == 'Unknown' || body?.error == 'Unsupported' ||
        body?.error == 'Refused' && UNKNOWN.test(message)) ||
    code == 404 && body?.error == 'NotFound' &&
      (message == 'no route' || message.startsWith('no route for '))
}

/** How long an object's work behind an answer waits once its caller has read
 * the answer through (`onceRead`), so the runtime has sent it on: the runtime
 * sends an answer on in turns of its own event loop, and what runs meanwhile
 * holds it, or, for a restart, cuts it off (T-149700, T-150814). */
export let BEAT = 100

/**
 * `answer`, calling `gone` once its caller has read its body through, or let
 * it go: the moment the answer has left the object. Work an object starts on
 * a timer as its handler returns runs before the runtime has sent the answer
 * on, which then waits out that work's CPU and has its writes confirmed
 * first (T-149700). An answer with no body (a socket's 101) is gone as it
 * returns.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let gone = 0
 * let answer = onceRead(new Response('ok'), () => gone++)
 * await new Promise((r) => setTimeout(r, 0))
 * assertEquals(gone, 0)
 * assertEquals([await answer.text(), gone], ['ok', 1])
 * onceRead(new Response(null, { status: 204 }), () => gone++)
 * assertEquals(gone, 2)
 * ```
 */
export let onceRead = (answer: Response, gone: () => void): Response => {
  let body = answer.body
  if (!body) {
    gone()
    return answer
  }
  let went = false
  let go = () => {
    if (!went) gone()
    went = true
  }
  let reader = body.getReader()
  let read = new ReadableStream<Uint8Array>({
    async pull(into) {
      try {
        let next = await reader.read()
        if (!next.done) return into.enqueue(next.value)
        into.close()
        go()
      } catch (e) {
        into.error(e)
        go()
      }
    },
    cancel(why) {
      go()
      return reader.cancel(why)
    },
  }, { highWaterMark: 0 })
  return new Response(read, {
    status: answer.status,
    statusText: answer.statusText,
    headers: answer.headers,
  })
}

// The words a store that runs an older deploy than its caller answers a
// refusal in. The caller's door sends a `retryable` answer again (door.ts
// `thrown`), so its retries wait for the runtime to start the store on the
// caller's deploy.
let SKEWED =
  'Durable Object on an older deploy refused a caller on a newer one:'

/**
 * The failure a refusal is, when the object that answered it runs an older
 * deploy than its caller: the runtime has not moved it onto the caller's
 * code yet, so what it refused may be only what its code does not know yet, a row or a door the caller's deploy
 * added. The caller sends it again, retryable, until newer code answers;
 * the store reports nothing, since a refusal the newer code repeats was the
 * caller's own mistake. Any other answer is null.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let mine = { id: 'a', timestamp: '2026-10-12T16:00:00Z' }
 * let newer = new Headers({ [WORKER_VERSION]: 'b', [WORKER_VERSION_AT]: '2026-10-12T16:30:00Z' })
 * let no = Response.json({ error: 'Refused', message: 'unknown component release_remake' }, { status: 400 })
 * let e = await skewed(newer, mine, no)
 * assertEquals(
 *   e?.message,
 *   'Durable Object on an older deploy refused a caller on a newer one: ' +
 *     'unknown component release_remake',
 * )
 * assertEquals(e?.retryable, true)
 * assertEquals(await skewed(new Headers(), mine, no), null)
 * assertEquals(await skewed(newer, mine, new Response('ok')), null)
 * assertEquals(await skewed(newer, mine, no, 'yak-store'), null)
 * ```
 */
export let skewed = async (
  headers: Headers,
  mine: Meta | null | undefined,
  answer: Response,
  owner = releaseOwner,
): Promise<
  | (Error & {
    retryable: true
    running: string
    caller: string
    refusal: Refusal
  })
  | null
> => {
  let theirs = caller(headers), here = versionOf(mine)
  if (answer.status != 400 && answer.status != 404) return null
  // An independent Store can stay on the same version across later kernel
  // releases. Only its own upload timestamps describe its code updates.
  if (owner && theirs?.worker != owner) return null
  if (!theirs || !here || !newer(theirs, here)) return null
  let said = await refusalOf(answer)
  if (!refuses(answer.status, said)) return null
  let why = typeof said?.message == 'string' ? said.message : answer.status
  return Object.assign(new Error(`${SKEWED} ${why}`), {
    name: 'Skewed',
    retryable: true as const,
    running: here.id,
    caller: theirs.id,
    refusal: { status: answer.status, body: said },
  })
}

/** The refusal a store behind its caller gave, as `skewed` carries it. */
export type Refusal = { status: number; body: unknown }

/**
 * The answer when every resend met a store still behind its caller. A
 * directory query whose compiler refusal the caller did not confirm is
 * still waiting for the new code. Give that failure its own status.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let mine = { id: 'a', timestamp: '2026-10-12T16:00:00Z' }
 * let newer = new Headers({ [WORKER_VERSION]: 'b', [WORKER_VERSION_AT]: '2026-10-12T16:30:00Z' })
 * let body = { error: 'Refused', message: 'no component called zzqx' }
 * let e = (await skewed(newer, mine, Response.json(body, { status: 400 })))!
 * // What the caller's door holds of the store's 503: its words and its body.
 * let said = { message: e.message, refusal: e.refusal }
 * let failure = Object.assign(new Error(said.message), { said })
 * let answer = settled(failure)!
 * assertEquals([answer.status, await answer.json()], [400, body])
 * assertEquals(settled(new Error('Network connection lost.')), null)
 * ```
 */
export let settled = (
  failure: unknown,
  directoryRead = false,
): Response | null => {
  if (!(failure instanceof Error) || !failure.message.startsWith(SKEWED)) {
    return null
  }
  let said = (failure as {
    said?: { refusal?: { status?: number; body?: Partial<RefusalBody> } }
  }).said
  let { status, body } = said?.refusal ?? {}
  if (
    directoryRead && (body?.error == 'Unknown' || body?.error == 'Unsupported')
  ) {
    return Response.json(said, { status: 503 })
  }
  let why = failure.message.slice(SKEWED.length).trim()
  return Response.json(body ?? { error: 'Refused', message: why }, {
    status: typeof status == 'number' && status >= 400 && status < 500
      ? status
      : 400,
  })
}

/**
 * The fault a store still behind its caller is reported under: the path,
 * and the word its older code refused, so each new word a deploy brings is
 * its own bug and none is buried under another's.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let failure = (why: string) => new Error(`Durable Object on an older deploy refused a caller on a newer one: ${why}`)
 * assertEquals(
 *   behind(failure('no component called reconnecting (closest declared: .connection)'), '/query?q=1'),
 *   'behind:/query .reconnecting',
 * )
 * assertEquals(behind(failure('unknown component: release_remake — the app has not been deployed'), '/apply'), 'behind:/apply .release_remake')
 * assertEquals(behind(failure('no such door'), '/apply'), 'behind:/apply')
 * ```
 */
export let behind = (failure: unknown, path: string): string => {
  let at = path.split('?')[0]
  let word = failure instanceof Error &&
    failure.message.slice(SKEWED.length).trim().match(UNKNOWN)?.[1]
  return word ? `behind:${at} .${word}` : `behind:${at}`
}
