// A call that outlasts its caller (T-141686). An agent's client waits about a
// minute for a tool call (the claude.ai connector said "The operation timed
// out." at 60 s), and a release can take longer: one that compiles in a cold
// container, or again under a compiler rollout, released jeff/yak-sh v42 92 s
// after it was asked, to a caller that had heard a timeout. A Worker cannot
// finish work after it answers (`waitUntil` lends 30 s), so a tool that may
// take longer than its caller waits (tools.ts `outlasts`) runs in a Durable
// Object, one per caller, tool and target (index.ts `Outlast`, outlast-home.ts),
// where pending I/O keeps the object up until the work ends (wrangler.toml
// `durable_object_io_tasks_prevent_eviction`). Each set of arguments is a run
// of its own inside it.
//
// The door waits {@link PATIENCE} for it, and within that the answer is the
// tool's own. Past it, the answer says the call is still running, and what it
// is doing, where the tool has said (tool.ts `Ctx.doing`). The next
// call with the same key joins a run still going, or is handed the answer of
// one nobody heard, once, in place of running again.
import type { AppWork } from './app-following.ts'
import type { ScriptAttempt } from '@yaks/code-mode/worker-loader'
import type { Bundle } from '@yaks/graph'
import { mint } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { evicted, jittered, retried } from '@yaks/durable-object/resets'
import { type Clock, system } from '@yaks/fp'
import { type Heard, KEPT, PATIENCE } from '@yaks/tools/outlast'
import { CallError } from '@yaks/tools/errors'
import { WAITED } from '@yaks/release/stages'
import type { PreparedPreview, PreviewWork } from '@yaks/release/preview'
import type { Caller } from '@yaks/identity/session'
import type { Outside } from '@yaks/connector/person-said'
import { reported } from '@yaks/workerd/defects'
import { opened, seal } from '@yaks/platform/seal'
import { left } from '@yaks/workerd/waits'
import { homeOf } from './outlast-home.ts'

export type OperatorScope = {
  space: string
  administrative?: boolean
  local: boolean
}

/** A call, as the door hands it to the object: the tool, what it was asked,
 * and who asked through which credential. */
export type Asked = {
  tool: string
  args: Record<string, unknown>
  call?: string
  person: string
  who?: Caller
  mcpSession?: string
  /** the agent's conversation it is work for (app-following.ts) */
  work?: AppWork
  /** the conversation outside yaks.app it came from (tool.ts `Ctx.talk`) */
  talk?: Outside
  operator?: OperatorScope
  patience?: number
  /** Read this run's answer without starting any work. */
  pickup?: string
  run?: string
  receipt?: string
}

type ToolRun = {
  call(asked: Asked, object?: string): Promise<Heard>
  invoke(object: string, key: string, asked: Asked): Promise<Heard>
  invokeOperator(object: string, key: string, asked: Asked): Promise<Heard>
}

type Runs = {
  idFromName(name: string): unknown
  get(id: unknown): ToolRun
}

/** The objects calls outlast their callers in (index.ts `Outlast`). */
export type Outlasts = {
  idFromName(name: string): unknown
  get(id: unknown): ToolRun & {
    effect(attempt: string): Promise<void>
    preparePreview(
      work: PreviewWork,
      wait: number,
      after?: number,
    ): Promise<PreparedPreview | null>
  }
}

/** Where an outlasting script records that it is about to change state. */
export type ScriptRun = { attempt: ScriptAttempt; before(): Promise<void> }

let heardFrom = async (
  objects: Runs,
  object: string,
  asked: Asked,
  time: Clock,
  marks: string[],
): Promise<Heard> => {
  let id = objects.idFromName(homeOf(object))
  let start = time.now()
  let patience = asked.patience ?? PATIENCE
  let next = () => ({
    ...asked,
    patience: Math.max(0, patience - (time.now() - start)),
  })
  let sends = 0
  let failed = 0, backoff = 0
  let send = async (invoke: (stub: ToolRun) => Promise<Heard>) => {
    sends++
    let at = time.now()
    try {
      return await invoke(objects.get(id))
    } catch (error) {
      failed += time.now() - at
      throw error
    }
  }
  let { receipt, who } = asked
  let key = receipt
    ? derivedEid(JSON.stringify([
      object,
      receipt,
      who?.via,
      who?.instrument,
      who?.connection ?? who?.grant,
    ]))
    : mint()
  let invoking = () =>
    send((stub) => {
      if (asked.pickup) return stub.call(next(), object)
      // An older object ignores the Operator scope on the connector endpoint.
      if (asked.operator) return stub.invokeOperator(object, key, next())
      return stub.invoke(object, key, next())
    })
  let pause = jittered(time)
  try {
    return await retried(invoking, true, evicted, async (ms) => {
      let at = time.now()
      try {
        await pause(ms)
      } finally {
        backoff += time.now() - at
      }
    })
  } catch (error) {
    // The previous deploy's object still accepts the legacy call. Workerd
    // rejects the missing method before running any of the object's code.
    if (
      sends != 1 || asked.pickup || receipt || !(error instanceof Error) ||
      error.name != 'TypeError' ||
      error.message !=
        'The RPC receiver does not implement the method "invoke".'
    ) throw error
    return await send((stub) => stub.call(next(), object))
  } finally {
    marks.push(`outlast_rpc;dur=${time.now() - start}`)
    // Like hops in Server-Timing, sends is a count, not a duration.
    if (sends > 1) marks.push(`outlast_sends;dur=${sends}`)
    if (failed) marks.push(`outlast_failed_rpc;dur=${failed}`)
    if (backoff) marks.push(`outlast_backoff;dur=${backoff}`)
  }
}

let said = (body: string, value?: Record<string, unknown>, call?: string) => [{
  entity: { eid: '$said' },
  content: { body },
  output: { ...call ? { source: call } : {}, ...value ? { value } : {} },
}]

// A late answer is the run a caller was told to call again for, which ended
// between its calls: this call started nothing, and the next one runs anew.
// It never says the run is still going, so a caller polling for that ends.
let earlier = (name: string, asked: string) =>
  `This is how the ${name} asked at ${asked} with the same arguments ended; ` +
  'it ended between calls, so this call started nothing. Changes made ' +
  `after it was asked are not in it: call ${name} again to run it anew.\n`

type Result = {
  key: string
  tool: string
  asked: string
  run?: string
  person: string
  scope: string | null
}

let scopeOf = (who?: Caller) =>
  who?.agent == 'operator' && who.actor
    ? `operator:${who.actor}:${who.instrument ?? ''}`
    : who?.spaceEid ?? who?.space ?? null

/** What a request keeps after the run's wait for the rest of its answer:
 * with the gateway's 50 s deadline, a call asked at once waits all of
 * {@link PATIENCE}. */
let REST = 10_000

/** How long the door waits on the run: the call's patience, ended
 * {@link REST} before the request answers without it (waits.ts `left`), so a
 * call asked late in its request, after a slow directory read, hears that it
 * is still running and not the request's deadline. */
let waitFor = (patience = PATIENCE, rest = left()) =>
  rest == null ? patience : Math.max(0, Math.min(patience, rest - REST))

/** The door's half: the call, run in the object for its key, and its answer
 * as the caller hears it. */
export let outlasted = async (
  objects: Runs,
  key: string,
  asked: Asked,
  progress?: string,
  secret?: string,
  include?: (header: string) => void,
  time: Clock = system,
  onContext?: (context: unknown) => Promise<void>,
): Promise<Bundle[]> => {
  let name = asked.tool
  let start = time.now()
  let marks: string[] = []
  let heard: Heard
  try {
    heard = await heardFrom(
      objects,
      key,
      { ...asked, patience: waitFor(asked.patience) },
      time,
      marks,
    )
    if (!('running' in heard) && heard.timing) marks.push(heard.timing)
    // A pickup (result_wait) waits on a run an earlier call started.
    if (asked.pickup) marks.push(`${WAITED};dur=${time.now() - start}`)
  } finally {
    if (marks.length) include?.(marks.join(', '))
  }
  if ('running' in heard) {
    let { running, doing } = heard
    let handle = secret && await seal(
      'tool-result',
      {
        key,
        tool: name,
        asked: running,
        run: heard.run,
        person: asked.person,
        scope: scopeOf(asked.who),
      } satisfies Result,
      secret,
    )
    // One next step, taken at once: it waits for the answer itself, so a
    // caller has no reason to sleep before it.
    let wait = `it waits up to ${
      Math.round((asked.patience ?? PATIENCE) / 1000)
    } seconds for the answer, so call it now without waiting first.`
    let next = handle &&
      `result_wait ${JSON.stringify({ result_handle: handle })}`
    return said(
      (doing
        ? `${name} asked at ${running} is still running: ${doing}.`
        : progress ??
          `${name} asked at ${running} is still running, and goes on.`) +
        (handle
          ? ` Call result_wait with the result_handle. Send ${next}; ${wait}`
          : ` Call ${name} again with the same arguments: ${wait}`),
      {
        running: true,
        asked: running,
        ...doing ? { doing } : {},
        ...handle ? { result_handle: handle } : {},
      },
      asked.call,
    )
  }
  let before = heard.late ? earlier(name, heard.asked) : ''
  if ('failed' in heard) {
    let failure = Error(before + heard.failed)
    reported(failure)
    throw failure
  }
  if ('refused' in heard) {
    let { code, text, summary } = heard.refused
    throw new CallError(
      code,
      summary ?? text,
      (summary ? text.slice(summary.length + 1) : '') +
          (before ? '\n' + before.trimEnd() : '') || undefined,
    )
  }
  if (!heard.late && heard.context != null) await onContext?.(heard.context)
  return heard.said.map((b) => {
    let content = b.content as { body?: string } | undefined
    return before && content
      ? { ...b, content: { ...content, body: before + (content.body ?? '') } }
      : b
  })
}

/** A handle belongs to the person and credential scope that started the run. */
export let resultOf = async (
  objects: Runs | undefined,
  secret: string | undefined,
  handle: string,
  person: string | null,
  who?: Caller,
  call?: string,
  include?: (header: string) => void,
  time?: Clock,
): Promise<Bundle[]> => {
  let result = secret && person &&
    await opened<Result>('tool-result', handle.trim(), secret)
  if (
    !objects || !result || result.person != person ||
    result.scope != scopeOf(who)
  ) {
    throw new CallError(
      'missing',
      'No pending tool result with that handle.',
      'Copy the full result_handle from the first JSON block or structuredContent ' +
        'of the pending reply, in this conversation or your client tool history. ' +
        'Use the same sign-in and ' +
        `space scope. Completed answers are kept for ${KEPT / 60_000} minutes.`,
    )
  }
  return outlasted(
    objects,
    result.key,
    {
      tool: result.tool,
      person: result.person,
      who,
      call,
      args: {},
      pickup: result.asked,
      run: result.run,
    },
    undefined,
    secret,
    include,
    time,
  )
}
