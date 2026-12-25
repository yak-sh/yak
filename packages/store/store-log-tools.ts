// The tools that look inside a store and retry what it left undone: its size,
// a trace of its next requests, its kept writes, and its failed effect runs.
// Each asks the store's kernel-only doors (./store-inspect.ts, ./write-log.ts)
// once the caller is found to own the space or to be the platform's admin.
import type { Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { refuse, rejected, text } from '@yaks/tools/arguments'
import {
  CallError,
  commandRef,
  type RefusalText,
  refusalWords,
} from '@yaks/tools/errors'
import { KERNEL } from './meta.ts'
import { inspect as inspectStore } from './store-inspect.ts'
import { DIRECTORY, PLATFORM_SPACE } from '@yaks/platform/names'
import {
  type AppAt,
  owner,
  type Reach,
  saying,
} from '@yaks/platform/tool-reach'
import { mark, putDirectoryBack } from './store-recovery.ts'
import { inspect, retry, retryEffects, said } from './write-log.ts'

type Reached = Pick<Reach, 'admin' | 'app' | 'retained'>

let nameOf = ({ space, app }: AppAt) => `${space.slug}/${app.slug}`

let optional = (v: unknown) => v == null ? undefined : Number(v)

// The app as its owner, one in the trash included.
let inspected = async (reach: Reached, args: Comp) => {
  try {
    return owner(await reach.retained(args))
  } catch (e) {
    if (!(e instanceof CallError) || e.code != 'access') throw e
    throw refuse(
      'access',
      refusalWords(
        e.message,
        ' Store inspection requires an owner of the space. Connect ',
        'with your owner account, then retry with space and app from ',
        commandRef('app_list', {}),
        '.',
      ),
    )
  }
}

let owned = async (reach: Reached, args: Comp) =>
  owner(await reach.app(args, true))

let asAdmin = async (reach: Reached, advice: RefusalText) => {
  if (await reach.admin()) return
  throw refuse('access', refusalWords('platform admin required. ', advice))
}

let inspection = async ({ store }: AppAt, args: Comp) =>
  saying('', {
    ...await inspectStore(store, {
      seq: optional(args.seq),
      eid: args.eid == null ? undefined : String(args.eid),
      ...args.since != null || args.until != null
        ? {
          deletions: {
            since: String(args.since ?? ''),
            until: String(args.until ?? ''),
            after: optional(args.after),
          },
        }
        : {},
    }),
  })

let traced = ({ store }: AppAt, args: Comp) =>
  store.consume(
    '/trace',
    async (response) => {
      let value = await response.json() as Comp
      if (!response.ok) {
        throw rejected(response.status, String(value.message ?? ''))
      }
      return value
    },
    {
      method: 'POST',
      body: JSON.stringify({
        next: Number(args.next),
        rate: optional(args.rate),
      }),
    },
    KERNEL,
  )

/** The runs of these tools, for a caller's reach. */
export let logRuns = (reach: Reached): Runs => ({
  store_trace: async (call) => {
    let args = argsOf(call)
    await asAdmin(
      reach,
      refusalWords(
        'Connect with a platform-admin account and retry ',
        commandRef('store_trace'),
        '.',
      ),
    )
    return saying('', await traced(await reach.app(args, true, true), args))
  },

  store_inspect: async (call) => {
    let args = argsOf(call)
    return await inspection(await inspected(reach, args), args)
  },

  admin_store_inspect: async (call) => {
    let args = argsOf(call)
    await asAdmin(
      reach,
      refusalWords(
        'Space owners can call ',
        commandRef('store_inspect'),
        ' with the same arguments.',
      ),
    )
    let at = await reach.retained(args, true)
    // Where the store stands now, the directory's included: read, never moved.
    if (args.recovery === true) {
      let { from, restores } = await mark(at.store)
      return saying('', {
        recovery: { bookmark: from, ...restores ? { restores } : {} },
      })
    }
    return await inspection(at, args)
  },

  admin_directory_restore: async (call) => {
    let args = argsOf(call)
    await asAdmin(
      reach,
      refusalWords(
        'An app is put back with ',
        commandRef('store_restore'),
        '.',
      ),
    )
    let bookmark = text(args.bookmark, 'bookmark')
    let at = await reach.retained({
      space: PLATFORM_SPACE,
      app: DIRECTORY.name.slice(PLATFORM_SPACE.length + 1),
    }, true)
    let done = await putDirectoryBack(at.store, bookmark, at.who.person)
    return saying(
      `The directory was put back to ${done.to}. To undo it, restore ` +
        `${done.from}.`,
      { restored: done },
    )
  },

  store_writes: async (call) => {
    let args = argsOf(call)
    let at = await inspected(reach, args)
    let seq = optional(args.seq)
    let writes = await inspect(at.store, seq, args.recent === true)
    return saying(
      writes.length
        ? said(writes, seq != null)
        : `no kept writes in ${nameOf(at)}`,
      { writes },
    )
  },

  store_retry: async (call) => {
    let args = argsOf(call)
    let at = await owned(reach, args)
    let seq = Number(args.seq)
    let writes = await retry(at.store, seq)
    return saying(
      writes.length
        ? `in ${nameOf(at)}, write ${said(writes, true)}`
        : `write ${seq} applied in ${nameOf(at)}`,
      { writes },
    )
  },

  store_effect_retry: async (call) => {
    let args = argsOf(call)
    let at = await owned(reach, args)
    let of = String(args.of)
    let retried = await retryEffects(at.store, of)
    return saying(
      `retried ${retried} failed run(s) of ${of} in ${nameOf(at)}`,
      {
        retried,
      },
    )
  },
})
