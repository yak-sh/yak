// A store put back to a moment, and what it settles before it answers again.
// An app carries its sales across (./app-rewind.ts); the directory goes back
// only as a restore that carries its revision, which its host lends. The rest
// of `/restore` is the object's own bookmarks.
import {
  type Bookmarked,
  bookmarks,
  RESTORING,
} from '@yaks/durable-object/bookmarks'
import type { Notes } from '@yaks/durable-object/notes'
import { Closed } from '@yaks/durable-object/rewind'
import { once } from '@yaks/durable-object/stage'
import {
  type AppRewind,
  appRewind,
  type AppRewindHost,
  type AppRewindMark,
} from './app-rewind.ts'

/** What a store lends its rewinds. */
export type StoreRewindsHost =
  & Pick<
    AppRewindHost,
    | 'bucket'
    | 'clock'
    | 'receipts'
    | 'receipt'
    | 'sales'
    | 'replay'
    | 'stall'
    | 'failed'
  >
  & {
    name: () => string
    read: (key: 'rewind' | 'eids') => string | null
    write: (key: 'rewind' | 'eids', value: string) => void
    storage: () => Bookmarked & { sync?: () => Promise<void> }
    /** the bookmarks the object noted of itself */
    notes: () => Notes | undefined
    /** whether this store is the directory */
    directory: () => boolean
    /** the directory's own rewind, once it has one */
    rewind: () => { heard: () => unknown; settle: () => unknown } | undefined
    /** the directory's half of `/restore`, or nothing where bookmarks answer */
    recover: (request: Request) => Promise<Response | undefined>
    fences: { forget: () => Promise<void>; reopen: () => void }
    /** has the lexicon forget this store's words */
    lexicon: () => Promise<void>
    /** the filter the directory names of this store's eids */
    eids: { keeps: () => boolean; forgot: () => Promise<unknown> }
    /** sets the alarm that came back with the rows, or rings now if asked */
    renew: (fallback?: number) => Promise<unknown>
    /** runs work free of the store's ceiling */
    free: <T>(work: () => T) => T
    confirming: <T>(work: () => T | Promise<T>) => Promise<T>
    /** whether the object can restart itself */
    restarts: () => boolean
    abort: (why: string) => void
  }

export type StoreRewinds = {
  app: AppRewind
  /** answers `/restore` and `/restore-app` */
  door: (request: Request) => Promise<Response>
  /** settles a rewind the store woke from, once, before it answers anyone */
  ready: () => Promise<void>
  restart: () => Response
  /** the rewind is scheduled, or may be: restarts the object */
  moved: () => Response
  /** whether the object waits only to wake at the moment it goes back to */
  rewound: () => boolean
  /** whether rows are being put back, or are about to be */
  rewinding: () => boolean
}

/** The rewinds of one incarnation of a store. */
export let storeRewinds = (host: StoreRewindsHost): StoreRewinds => {
  let restored = once()
  let rewound = false, rewinding = false
  let mark = (): AppRewindMark | null =>
    JSON.parse(host.read('rewind') ?? 'null')

  let restart = () => {
    host.abort(RESTORING)
    return Response.json({ ok: true })
  }

  let app = appRewind({
    ...host,
    mark,
    keep: (mark) => host.write('rewind', JSON.stringify(mark)),
    begin: async () => {
      // The rows put back may hold eids the filter the directory names
      // lacks: it names none until the store makes one of the rows it holds.
      let keeps = host.eids.keeps()
      rewinding = true
      await host.fences.forget()
      if (keeps) await host.eids.forgot()
      await host.lexicon()
    },
    abandon: () => {
      rewinding = false
      host.fences.reopen()
      restored.forget()
    },
    moved: () => {
      rewound = true
    },
    restart,
    replayed: async () => {
      // What the put-back rows say this store told is from before: the
      // directory names no filter since the rewind began (`begin`), and the
      // bytes of the one the rows name may be gone, so it is made afresh.
      if (host.read('eids')) host.write('eids', 'null')
      // The alarm came back with the rows, and nothing scheduled it.
      await host.renew()
      await host.storage().sync?.()
    },
  })

  let replay = async () => {
    if (!host.directory()) return await app.settle(host.name())
    let was = mark()?.id
    await host.rewind()?.settle()
    // The restored file may have work but no deliverable alarm. Renew the
    // stored alarm if it came back, otherwise give the restored work a turn.
    if (mark()?.id != was) await host.renew(host.clock().now())
  }

  return {
    app,
    restart,
    moved: () => {
      rewound = true
      return restart()
    },
    rewound: () => rewound,
    rewinding: () => rewinding || rewound,
    ready: async () => {
      // Each request that waits on this start times the bucket's answer for
      // itself, whichever of them began the start.
      if (host.directory() && restored.holds) {
        await host.confirming(() => host.rewind()?.heard())
      }
      await restored.run(() =>
        host.free(replay).catch((error) => {
          restored.forget()
          if (!(error instanceof Closed)) host.failed(error, 'replay rewind')
          throw error
        })
      )
    },
    // An app's lexicon is forgotten first, since the rows a restore brings
    // back may hold words it never had.
    door: async (request) => {
      if (host.directory() && new URL(request.url).pathname == '/restore') {
        let answer = await host.recover(request)
        if (answer) return answer
      }
      let answer = await app.door(request, host.name())
      if (answer) return answer
      return bookmarks(
        host.storage(),
        request,
        (error) => host.failed(error, 'restore'),
        async () => {
          await host.fences.forget()
          await host.lexicon()
        },
        host.notes(),
      )
    },
  }
}
