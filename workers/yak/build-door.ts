// The kernel's door to a space's Builder, the object its Operator runs in:
// its request protocol, independent of the Durable Object itself.
import {
  carried,
  INSPECT,
  KEPT,
  paged,
  TASKS,
} from '@yaks/operator/operator-kernel-marks'
export { carried, INSPECT, KEPT, paged }
import {
  calledOf,
  type Calling,
  operatorCalling,
  REPEATABLE,
} from '@yaks/operator/operator-calling'
import {
  type HistoryAsked,
  historyOf,
  operatorHistory,
  type OperatorRead,
} from '@yaks/operator/operator-history'
import {
  opensOf,
  operatorOpen,
  operatorSettle,
} from '@yaks/operator/operator-open'
import type { Open } from '@yaks/operator/operator-settle'
import { operatorRemove } from '@yaks/operator/operator-removing'
import { copiedOf, operatorSkillCopy } from '@yaks/operator/operator-skill-copy'
import type { Copy } from '@yaks/operator/operator-skills'
import { spaceOf } from '@yaks/platform/hosted-children'
import { audit } from '@yaks/admin/action'
import { appStore, type Directory, directoryOf, stamping } from './directory.ts'
import type { Asking, Merges } from '@yaks/release/draft-merge'
import { jittered, retried } from '@yaks/durable-object/resets'
import { type Level } from '@yaks/member'
import {
  ahead,
  callOf,
  type FetchCall,
  HEARD,
  WAKE,
  WARM,
} from '@yaks/store/door'
import { apart } from '@yaks/workerd/hops'
import { background, caught } from '@yaks/workerd/defects'
import { operatorSend, type Sending } from '@yaks/operator/operator-send'
import type { Withholds } from '@yaks/model'
import {
  type Kept,
  keptOf,
  personSaid,
  type Said,
} from '@yaks/connector/person-said'
import { operatorRepairs, underwayOf } from '@yaks/operator/operator-repairs'
import {
  type Inspected,
  inspectedOf,
  type Inspecting,
  operatorInspect,
} from '@yaks/operator/operator-inspect'
import {
  type Joined,
  joinedOf,
  type Joining,
  operatorJoin,
} from '@yaks/operator/operator-join'
import type { Bundle, Graph } from '@yaks/graph'
import {
  and,
  type Clause,
  eq,
  every,
  list,
  stringify,
  want,
} from '@yaks/query/core'
import {
  operatorReading,
  type Read,
  type Reading,
  readingOf,
} from '@yaks/operator/operator-reading'
import type { Space } from '@yaks/platform/directory-types'
import type { KeptFile } from '@yaks/serving/space-file'
import type { ResultSummary } from '@yaks/context/result'
import { type Settings, worn } from '@yaks/operator/operator-worn'
import type { Env } from './env.ts'
import type { Who } from '@yaks/platform/caller'
import { acting, asCaller, type Calls, vouched } from '@yaks/platform/caller'
import { SKILL_ROWS, skillsIn } from '@yaks/persona/skills'
import { answered, metaOf } from '@yaks/store/meta'
import { graphOver } from '@yaks/store/store-graph'
import { type Door, doorOf } from '@yaks/durable-object/door'
import { system, within } from '@yaks/fp'
import { refuse, rejected } from '@yaks/tools/arguments'
import type { Happened } from '@yaks/platform/directory-types'

import {
  answerOf,
  askedBy,
  CONTENT_APP,
  type KernelAsk,
  kernelAsk,
  NOBODY,
  NOT_A_WRITER,
  READY,
  SEAT,
  SEATED,
  seated,
  seatOf,
  SPACE,
  WITHHOLDS,
} from '@yaks/operator/operator-seat'
import type { Across } from '@yaks/operator/operator-handoff-door'
import { followed, OWED } from '@yaks/operator/operator-incarnation'
import { recovery } from '@yaks/operator/operator-reset'

export {
  askedBy,
  CONTENT_APP,
  NOBODY,
  NOT_A_WRITER,
  OWED,
  READY,
  SEAT,
  SEATED,
  seated,
  seatOf,
  SPACE,
  WITHHOLDS,
}

/** What a socket remembers about itself across a hibernation: who is on the
 * other end, and which space they opened it in. The attachment is the only
 * memory a socket has, and 2KB is far more than these three want. */
export type Held = {
  person: string
  role: Level | null
  space: string
  administrative?: boolean
  contentApp?: string
  /** the agent asking for the person, where it is not their own hand (an
   * outside agent through the connector or the CLI, M-31958): what it says is
   * recorded as its own, never as theirs */
  actor?: string
  /** the outputs that agent may have no model make (session.ts `Who`) */
  withholds?: Withholds
  /** the session on their own yak.sh whose yak CLI call this is (`yak_run`) */
  run?: string
  // What the space's Operator is called, and where a conversation opens by
  // its id, for a page watching it.
  called?: string
  opens?: string
}

export let operatorReady = async (
  env: Env,
  space: string,
  on: 'machine' | 'funds',
  person?: string,
) => {
  let response = await kernelOf(env, space)(READY, { on, person })
  await response.body?.cancel()
  if (!response.ok) {
    throw new Error(`Operator readiness returned ${response.status}`)
  }
}

/** This space's object. The name is the space's eid, which never moves — a
 * slug does. A request's waits on it are its `operator_wait` (@yaks/workerd/timing).
 *
 * An answer that says the object owes work (`OWED`) is had whole here, and the
 * object woken behind it (`woken`): the runtime sends an answer on in turns
 * of the object's event loop, so work the object began as its code let the
 * answer go held a first chat page 81-140 ms (T-149700), and only the caller
 * knows when the answer has arrived. A socket's 101, or a live stream, has
 * arrived as it is answered; a file, never held whole (door.ts `finite`),
 * once its last byte has passed. */
export let builderOf = (env: Env, space: string) => {
  let ask = callOf(spaceOf(env, space), jittered(env.CLOCK), 'operator_wait')
  return async (
    make: () => Request,
    options?: FetchCall,
  ): Promise<Response> =>
    followed(await ask(make, options), () => wake(env, space))
}

/** The kernel's word to this space's object (@yaks/operator/operator-seat). */
export let kernelOf = (env: Env, space: string): KernelAsk =>
  kernelAsk(builderOf(env, space), space)

/** A space's store as its kernel reads and writes it, every row whole and each
 * write the store's own (@yaks/operator/operator-worker-door), for the code of
 * the package that owns what is written. A write is recorded as `by`, where one
 * is named. */
export let spaceGraph = (
  env: Env,
  space: string,
  by?: string,
): ReturnType<typeof graphOver> =>
  graphOver(metaOf(
    doorOf((req) => {
      req.headers.set('x-yak-kernel', '1')
      req.headers.set(SPACE, space)
      return builderOf(env, space)(() => req.clone() as Request)
    }),
    by ? { 'x-yak-person': by } : {},
  ))

type Wiring = Pick<Env, 'BUILDER' | 'CLOCK'>

// A signal awaited is a wait on the Operator, named so a stall says so. Each
// says only "look again" (wake, warm, heard, seated, revive), so one sent
// twice does what one did, and a reset under it is sent again whatever object
// met it first (door.ts `callOf`).
let signal = (env: Wiring, space: string, path: string) =>
  callOf(spaceOf(env, space), jittered(env.CLOCK), 'operator_wait')(
    () =>
      new Request('https://builder' + path, {
        method: 'POST',
        headers: { 'x-yak-kernel': '1' },
      }),
    { replayable: true },
  )

let wake = (
  env: Env,
  space: string,
  retain?: (work: Promise<void>) => void,
): void =>
  ahead(
    () => signal(env, space, WAKE),
    { request: 'operator wake', space },
    retain,
  )

let WARM_FOR = 10_000
let warmed = new Map<string, number>()

let starting = (
  env: Env,
  space: string,
  path: string,
  retain?: (work: Promise<void>) => void,
): void => {
  let key = path + space
  let now = (env.CLOCK ?? system).now()
  if (now - (warmed.get(key) ?? -Infinity) < WARM_FOR) return
  warmed.delete(key)
  warmed.set(key, now)
  if (warmed.size > 1024) warmed.delete(warmed.keys().next().value!)
  if (path == WAKE) return wake(env, space, retain)
  ahead(
    () => signal(env, space, path),
    { request: 'operator prepare', space },
    retain,
  )
}

/** Start a space's Operator ahead of a visit once per isolate per warm window.
 * The wake behind an answer that owes work always goes through `wake`. */
export let woken = (
  env: Env,
  space: string,
  retain?: (p: Promise<void>) => void,
) => starting(env, space, WAKE, retain)

/** Start the Builder and load its store modules while the kernel reads the
 * seat for a conversation. The authorized read opens the store. */
export let prepared = (env: Env, space: string) => starting(env, space, WARM)

// How long a look at the colo's note may take: a match answers in a few
// milliseconds, and now and then in seconds (@yaks/directory/used `GLANCE`), by
// which time the directory has answered and the page wakes the Operator itself.
let GLANCE = 500
// How long a note stands, in seconds. A space seldom moves to another
// address, and a note that outlived the move wakes another space's Operator,
// once a visit, until the page notes the space it found.
let NOTED = 30 * 86_400

let noteOf = (person: string, slug: string) =>
  new Request(`https://operators.invalid/${person}/${encodeURIComponent(slug)}`)

/** Start the Operator of the space at `slug` as the colo last noted it for
 * `person` (`noting`), while the directory reads their seat. Returns the noted
 * space so the caller can refresh the note from the authoritative answer. */
export let foreseen = (
  env: Env,
  person: string,
  slug: string,
  start: (env: Env, space: string) => void = woken,
): Promise<string | null> => {
  let notes = env.OPERATOR_CACHE
  if (!notes || !person) return Promise.resolve(null)
  return apart(async () => {
    let found = await within(
      notes().then((c) => c.match(noteOf(person, slug))),
      GLANCE,
      env.CLOCK,
    )
    let space = found ? await found.text() : ''
    if (space) start(env, space)
    return space || null
  }).catch((error) => {
    caught(error, { request: 'operator note read' })
    return null
  })
}

/** Note in the colo the space whose Operator `person` can reach at `slug`,
 * or none where they write in none there, when the note `said`
 * (`foreseen`) is not that already. */
export let noting = (
  env: Env,
  person: string,
  slug: string,
  space: string | null,
  said: Promise<string | null>,
): void => {
  let notes = env.OPERATOR_CACHE
  if (!notes || !person) return
  background(
    apart(async () => {
      if ((await said ?? '') == (space ?? '')) return
      await (await notes()).put(
        noteOf(person, slug),
        new Response(space ?? '', {
          headers: { 'cache-control': `public, max-age=${NOTED}` },
        }),
      )
    }).catch((error) => caught(error, { request: 'operator note write' })),
  )
}

/** An app the space's Operator watches committed (graph.ts `#herald`): its
 * subscriptions over the space look again a beat later (build.ts `HEARD`).
 * 204 while one watches the space, 410 once none does. */
export let heard = (env: Wiring, space: string) => signal(env, space, HEARD)

/** The Builder's failure answer to a seat moving. */
class Unseated extends Error {
  constructor(status: number) {
    super(`the Builder answered ${SEATED} with ${status}`)
  }
}

/** A seat in the space moved: its Operator's subscriptions look again, and
 * its pages' sockets hold their people's seats as they are now (build.ts
 * `SEATED`). Sent again while the Builder answers a failure, as when it
 * cannot read a seat; a reset for a deploy is sent again by the door itself
 * (door.ts `callOf`). Any other failure is a fault, reported at once rather
 * than sent again for seconds. One lost all the same costs a socket's held
 * seat @yaks/durable-object/seats `FRESH`. */
export let reseated = (env: Wiring, space: string): Promise<void> =>
  retried(
    async () => {
      let answer = await signal(env, space, SEATED)
      await answer.body?.cancel()
      if (!answer.ok) throw new Unseated(answer.status)
    },
    true,
    (e) => e instanceof Unseated,
    jittered(env.CLOCK),
  )

/** A restored space's pending Operator work is due again. */
export let reviveBuilder = async (env: Wiring, space: string) => {
  let response = await signal(env, space, '/revive')
  if (!response.ok) {
    throw new Error(`${response.status} ${await response.text()}`)
  }
  await response.body?.cancel()
}

/**
 * A space's conversation, buried (T-34371). erase.ts is the only caller, and
 * it makes this call before the directory tombstone like everything else
 * outside the directory: a wipe that fails leaves the space still named, and
 * asking again finishes it, where a wipe after the row would leave a
 * transcript nothing points at and nobody could ask about again.
 *
 * It throws on a refusal for that reason — a delete that says a space is gone
 * has to have taken the conversation with it.
 */
export let wiped = async (env: Env, space: string) => {
  let r = await builderOf(env, space)(
    () =>
      new Request('http://builder/wipe', {
        method: 'POST',
        headers: { 'x-yak-kernel': '1' },
      }),
  )
  if (!r.ok) throw new Error(await r.text())
  await r.body?.cancel()
}

/**
 * The space's Operator as a restore asks it (recover.ts `putBack`): its own
 * `/restore` and `/restart` (build.ts), with the kernel's word on each and
 * nothing of any client's. Never sent twice: a restart's reset is its answer.
 * The restarted object is then told to take up what its restored rows owe,
 * since the alarm put back with them is not scheduled.
 */
export let operatorRecovery = (
  env: Env,
  space: string,
): Pick<Door, 'consume'> =>
  recovery({
    send: (path, init, headers) =>
      builderOf(env, space)(() =>
        new Request('http://builder' + path, {
          ...init,
          headers: { ...headers, 'x-yak-kernel': '1', [SPACE]: space },
        }), { replayable: false }),
    revive: () => reviveBuilder(env, space),
    report: (error) => caught(error, { request: 'operator revive', space }),
  })

// The space's Operator store through its @yaks/api (operator-api.ts), asked as
// `who`: its answer, or the refusal thrown.
let storeDoor = async (
  env: Env,
  space: Space,
  who: Who,
  door: 'query' | 'apply',
  said: unknown,
  options?: FetchCall,
  marks: Record<string, string> = {},
): Promise<unknown> => {
  let body = JSON.stringify(said)
  // An agent holding the person's credential speaks as itself (M-31958):
  // the Operator records its words as the agent's, for the person.
  let asking = acting(who).who
  let response = await builderOf(env, space.eid)(
    () =>
      new Request(`https://builder/api/${door}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...seated(space, asking),
          ...marks,
        },
        body,
      }),
    options,
  )
  if (!response.ok) throw await answered(response)
  return response.json()
}

/** What `q` answers in the space's Operator store, as `who` reads it. */
export let storeQuery = (env: Env, space: Space, who: Who, q: string) =>
  storeDoor(env, space, who, 'query', { q }, { readOnly: true })

// Loaded as an attachment is read: its package brings most of @yaks/session,
// which a door that only wakes or asks a store never runs.
let attachments = async () =>
  (await import('@yaks/operator/operator-attachment-reads'))
    .attachmentReads<Env, Who>({
      bucket: (env) => env.BLOBS,
      query: (...asked) => storeQuery(...asked),
    })

/** A person's Operator attachment by its id
 * (@yaks/operator/operator-attachment-reads). */
export let attachmentBytes = async (
  ...asked: [env: Env, space: Space, id: string, who: Who]
) => (await attachments()).attachmentBytes(...asked)

/** The same attachment, with its length and a streaming body. */
export let attachmentStream = async (
  ...asked: [env: Env, space: Space, id: string, who: Who]
) => (await attachments()).attachmentStream(...asked)

/** The shared Tasks query, at the kernel's word about the page and seat. */
export let storeTaskQuery = (env: Env, space: Space, who: Who, q: string) =>
  storeDoor(env, space, who, 'query', { q }, { readOnly: true }, {
    [TASKS]: '1',
    'x-yak-kernel': '1',
  })

/** The Tasks form's replayable call, with the form's id. */
export let storeTaskCall = (
  env: Env,
  space: Space,
  who: Who,
  id: string,
  title: string,
) =>
  storeDoor(
    env,
    space,
    who,
    'apply',
    operatorCalling({
      id,
      to: 'task_new',
      args: { title },
    }),
    { replayable: true },
    { [TASKS]: '1', 'x-yak-kernel': '1' },
  ) as Promise<Bundle[]>

/** The skills `space` keeps, as the caller reads its Operator's store. */
export let storeSkills = async (
  ctx: Calls & { env: Env },
  space: Space,
  role: Who['role'],
): Promise<Bundle[]> =>
  skillsIn(
    await storeQuery(
      ctx.env,
      space,
      asCaller(ctx, role),
      SKILL_ROWS,
    ) as Bundle[],
  )

/** Which of the repairs `ids` the space's Operator is working on, whoever
 * they run for (@yaks/operator/operator-repairs). */
export let storeRepairs = async (
  env: Env,
  space: Space,
  who: Who,
  ids: string[],
): Promise<string[]> =>
  underwayOf(
    await storeDoor(
      env,
      space,
      who,
      'query',
      { q: operatorRepairs({ space: space.eid, ids }) },
      { readOnly: true },
      { [KEPT]: '1' },
    ) as Bundle[],
  )

/** What operator_read reads of the space's Operator as `who`: a refusal with
 * status 404 where what it names is missing or not theirs. A read by the
 * platform's administrator is audited. */
export let storeHistory = async (
  env: Env,
  space: Space,
  who: Who,
  asked: Omit<HistoryAsked, 'space'>,
): Promise<OperatorRead> => {
  if (who.administrative) {
    await audit(stamping(env), who, {
      operation: 'operator_read',
      space: space.eid,
      ...asked.task ? { target: asked.task } : {},
    })
  }
  let read = historyOf(
    await storeDoor(
      env,
      space,
      who,
      'query',
      { q: operatorHistory({ ...asked, space: space.eid }) },
      { replayable: true },
      { [KEPT]: '1' },
    ) as Bundle[],
  )
  if (!read) throw new Error('The Operator store answered no history.')
  if (read.missing) {
    let { summary, detail } = read.missing
    throw Object.assign(new Error(`${summary}\n${detail}`), {
      status: 404,
      summary,
      detail,
    })
  }
  return read
}

/** What the platform's admin inspects of the space's Operator, whoever's it is
 * (@yaks/operator/operator-inspect). Listing everyone's work is audited. */
export let storeInspect = async <K extends Inspecting['read']>(
  env: Env,
  space: Space,
  who: Who,
  asked: Omit<Inspecting, 'space'> & { read: K },
): Promise<NonNullable<Inspected[K]>> => {
  if (asked.read == 'work') {
    await audit(stamping(env), who, {
      operation: 'operator_work',
      space: space.eid,
    })
  }
  let found = inspectedOf(
    await storeDoor(
      env,
      space,
      who,
      'query',
      { q: operatorInspect({ ...asked, space: space.eid }) },
      { readOnly: true },
      { [KEPT]: '1' },
    ) as Bundle[],
  )[asked.read]
  if (!found) {
    throw rejected(403, "Only the platform's admin inspects an Operator.")
  }
  return found
}

/** The space's Operator store as `who` reads it, for a read written over a
 * graph (@yaks/operator/operator-record `recordStatuses`): each of its reads
 * is a query of the store's. */
export let storeReads = (
  env: Env,
  space: Space,
  who: Who,
): Pick<Graph, 'read' | 'get'> => {
  let read = (q: string | Clause) =>
    storeQuery(env, space, who, typeof q == 'string' ? q : stringify(q))
  let get = (ids: string[], comps?: string[]) =>
    ids.length
      ? read(and(
        eq('entity.eid', list(...ids)),
        ...comps ? comps.map((name) => want(name)) : [every()],
      ))
      : Promise.resolve([])
  return { read, get } as Pick<Graph, 'read' | 'get'>
}

/** A conversation with the space's Operator, as a page of `who`'s opens on it
 * (@yaks/operator/operator-reading): nothing where it is missing or not
 * theirs. A read by the platform's administrator is audited. */
export let storeReading = async (
  env: Env,
  space: Space,
  who: Who,
  asked: Omit<Reading, 'space' | 'page'>,
): Promise<Read | undefined> => {
  if (who.administrative) {
    await audit(stamping(env), who, {
      operation: 'operator_conversation',
      space: space.eid,
      ...asked.open ? { target: asked.open } : {},
    })
  }
  return readingOf(
    await storeDoor(
      env,
      space,
      who,
      'query',
      { q: operatorReading({ ...asked, space: space.eid, page: true }) },
      { readOnly: true },
      { [KEPT]: '1' },
    ) as Bundle[],
  )
}

/** `bundles` written to the space's Operator store as `who`, as applied. */
export let storeApply = (
  env: Env,
  space: Space,
  who: Who,
  bundles: Bundle[],
) => storeDoor(env, space, who, 'apply', bundles) as Promise<Bundle[]>

/** Words sent to the space's Operator as `who`: the item's row, then the
 * drafts they spent. The item's eid keeps a send repeated across a reset
 * from being taken in twice. */
export let storeSend = (
  env: Env,
  space: Space,
  who: Who,
  sending: Sending,
) =>
  storeDoor(
    env,
    space,
    who,
    'apply',
    operatorSend(who.person ?? '', sending),
    { replayable: true },
    { [KEPT]: '1' },
  ) as Promise<Bundle[]>

/** What `who` brings as they come to the space, done in its Operator's store.
 * Said again across a reset it changes nothing more. */
export let storeJoin = async (
  env: Env,
  space: Space,
  who: Who,
  joining: Joining,
): Promise<Joined> =>
  joinedOf(
    await storeDoor(
      env,
      space,
      who,
      'apply',
      [operatorJoin(space.eid, joining)],
      { replayable: true },
      { [KEPT]: '1' },
    ) as Bundle[],
  )

// What the kernel alone writes to the store, as `who`.
let storeKept = (
  env: Env,
  space: Space,
  who: Who,
  bundles: Bundle[],
  options?: FetchCall,
) =>
  storeDoor(env, space, who, 'apply', bundles, options, {
    [KEPT]: '1',
  }) as Promise<Bundle[]>

// An Operator's refusal that only its older code gave, with nothing run.
class Outdated extends Error {}

/** The tool `to` called in the space's Operator as `who`, with the files kept
 * for its words: its value. One the Operator takes again under its id
 * (@yaks/operator/operator-calling `REPEATABLE`), such as a chat, is sent
 * again when a reset cuts it off; any other is sent once, unless an Operator
 * still on the code before a deploy refused it before running
 * anything (@yaks/operator/operator-outdated): that is sent again while the
 * Operator updates, and one that stays behind is answered as `unavailable`. */
export let storeCall = async (
  env: Env,
  space: Space,
  who: Who,
  to: string,
  args: Record<string, unknown>,
  beside: Pick<Calling, 'files' | 'talk'> = {},
): Promise<unknown> => {
  let asked = operatorCalling({ id: crypto.randomUUID(), to, args, ...beside })
  let send = async () => {
    try {
      return await storeKept(
        env,
        space,
        who,
        asked,
        REPEATABLE.has(to) ? { replayable: true } : undefined,
      )
    } catch (e) {
      let { status, message } = e as Error & { status?: number }
      if (status == 400 || status == 404) {
        let { outdated } = await import('@yaks/operator/operator-outdated')
        if (outdated(to, args, message)) {
          throw new Outdated(message, { cause: e })
        }
      }
      throw e
    }
  }
  try {
    return calledOf(
      await retried(
        send,
        true,
        (e) => e instanceof Outdated,
        jittered(env.CLOCK),
      ),
    )
  } catch (e) {
    if (!(e instanceof Outdated)) throw e
    throw refuse(
      'unavailable',
      `The Operator of ${space.slug} is still updating to the latest ` +
        `yaks.app and can't take this ${to} call yet. Nothing was done. ` +
        'Send the same call again in a few minutes.',
    )
  }
}

/** `ids` removed from the space's Operator with what exists only because of
 * them, where all are `who`'s: the eids removed. */
export let storeRemove = async (
  env: Env,
  space: Space,
  who: Who,
  ids: string[],
): Promise<string[]> =>
  (await storeKept(env, space, who, operatorRemove(ids)))
    .map((b) => b.entity.eid)

/** `copy` of a shared skill kept in the space as `who`: its row, and the text
 * it replaced, if any. */
export let storeSkillCopy = async (
  env: Env,
  space: Space,
  who: Who,
  copy: Copy,
) =>
  copiedOf(
    await storeKept(
      env,
      space,
      who,
      operatorSkillCopy(crypto.randomUUID(), copy),
    ),
  )

/** What waits in the space's Operator that `who` may settle. */
export let storeOpen = async (
  env: Env,
  space: Space,
  who: Who,
): Promise<Open[]> =>
  opensOf(
    await storeDoor(
      env,
      space,
      who,
      'query',
      { q: operatorOpen(space.eid) },
      { readOnly: true },
      { [KEPT]: '1' },
    ) as Bundle[],
  )

/** What `ids` name of that, settled by `who` for `reason`. */
export let storeSettle = async (
  env: Env,
  space: Space,
  who: Who,
  ids: string[],
  reason: string,
): Promise<Open[]> =>
  opensOf(await storeKept(env, space, who, operatorSettle({ ids, reason })))

/** A support request filed with `who`, who provides it, once however often it
 * is sent (@yaks/selling/support-contract `requestAsk`). */
export let storeSupport = (
  env: Env,
  space: Space,
  who: Who,
  ask: Bundle,
): Promise<Bundle[]> => storeKept(env, space, who, [ask], { replayable: true })

/** What `who` said to an assistant elsewhere, kept in the space's Operator
 * store as their words, once however often it is sent. */
export let storeSaid = async (
  env: Env,
  space: Space,
  who: Who,
  said: Omit<Said, 'person'>,
  told?: true,
): Promise<Kept> =>
  keptOf(
    await storeDoor(
      env,
      space,
      who,
      'apply',
      [personSaid(space.eid, said, told)],
      { replayable: true },
      { [KEPT]: '1' },
    ) as Bundle[],
  )

/** `space` as its Operator's settings say, read off its persona in its
 * store after writing `set` there, when given (operator-persona.ts
 * `setting`). A caller that read no seat sends none, and the object reads
 * it. */
export let settingsAt = async (
  env: Env,
  space: Space,
  who: Who,
  set?: Settings,
): Promise<Space> => {
  let response = await kernelOf(env, space.eid)(
    '/operator/settings',
    set ? { set } : {},
    { ...who.role ? seated(space, who) : {}, ...vouched(who) },
  )
  if (!response.ok) throw await answered(response)
  return worn(space, await response.json())
}

/** The kernel has checked the app's public access or the caller's membership. */
export let resultDoor = async (
  env: Env,
  space: Pick<Space, 'eid'>,
  reader: string,
  path: string,
  args: Record<string, unknown>,
) =>
  answerOf(
    await kernelOf(env, space.eid)(`/result/${path}`, { ...args, reader }, {
      'x-yak-person': reader,
    }),
  )

/** What an Operator reaches another space's through: the directory, and that
 * space's object at its handoff door. */
export let acrossSpaces = (env: Env): Across => ({
  dir: () => directoryOf(env.STORE),
  ask: async (to, kind, value) =>
    answerOf(
      await kernelOf(env, to)('/operator/handoff', { kind, ...value }),
    ),
})

/** A file a call brought back, attached beside the result that says so: the
 * result is its reader's, which makes the file theirs
 * (@yaks/operator/operator-owner). */
export let resultFile = async (
  env: Env,
  space: Pick<Space, 'eid'>,
  reader: string,
  kept: KeptFile,
  source?: string,
): Promise<ResultSummary> => {
  let [{ attachedOf }, { attachmentRows }] = await Promise.all([
    import('@yaks/operator/operator-files'),
    import('@yaks/blob/attachment'),
  ])
  let file = attachedOf(kept)
  let result = await resultDoor(env, space, reader, 'keep', {
    value: { file },
    source,
  }) as ResultSummary
  await spaceGraph(env, space.eid).apply(attachmentRows(result.id, [file]))
  return result
}

/** Tell a space's Operator what happened there, as input for the people it
 * concerns (@yaks/operator/operator-event): the kernel's to bring (build.ts
 * `/operator/tell`). A failure is reported, and never fails what it tells
 * of. */
export let tell = async (
  env: Env,
  space: Pick<Space, 'eid' | 'slug'>,
  telling: Happened,
) => {
  try {
    await recordEvent(env, space.eid, telling)
  } catch (e) {
    caught(e, { request: 'operator tell', space: space.slug })
  }
}

/** {@link tell}, surfacing delivery errors to a caller that retries. What
 * a bot did (@yaks/platform/bots `seenBy`), told to everyone in the space, is
 * told to nobody: people never see a bot join, leave or change anything. */
export let recordEvent = async (
  env: Env,
  space: string,
  telling: Happened,
) => {
  if (telling.to == space && telling.by && telling.by != space) {
    let [{ directory, fetch }, { bound }] = await Promise.all([
      import('./directory.ts'),
      import('./env.ts'),
    ])
    let dir = directory(bound(env.DIRECTORY, fetch, env))
    if ((await dir.bots([telling.by])).size) return
  }
  let response = await kernelOf(env, space)('/operator/tell', telling)
  await response.body?.cancel()
  if (!response.ok) {
    throw new Error(`the Operator was not told (${response.status})`)
  }
}

/** Ask a space's people a merge's questions, in its store. */
let askMerge = async (
  env: Env,
  space: Pick<Space, 'eid'>,
  asking: Asking,
): Promise<void> => {
  let { asked } = await import('@yaks/release/draft-merge')
  await spaceGraph(env, space.eid).apply(asked(asking))
}

/** What merging a released draft's preview rows is lent
 * (@yaks/platform/draft-merge). */
export let merges = (
  env: Env,
  dir: Pick<Directory, 'stamp' | 'appAt'> = directoryOf(env.STORE),
): Merges => ({
  store: (space, app) => appStore(env.STORE, space, app, env),
  directory: dir,
  ask: (space, asking) => askMerge(env, space, asking),
})
