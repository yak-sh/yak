// The private storage-only side of backup. Nothing here opens the graph,
// loads an app release or sets an alarm.
import { type Bookmarked, currentBookmark } from './bookmarks.ts'
import { type BackupSide, backupValues } from './backup-state.ts'
import { type Bounds, expired, snapshot, swept } from './snapshot.ts'
import { driver, type DurableStorage, freely } from './sql.ts'

export { backupState } from './backup-state.ts'

export type BackupStorage = DurableStorage & Bookmarked & {
  kv?: {
    get(key: string): unknown
    list(options: { limit: number; startAfter?: string }): Map<string, unknown>
  }
  getAlarm(): Promise<number | null>
}

export type BackupAsk = {
  op: 'bookmark' | 'copy'
  /** Opt in only on a backend proved to cover SQL, KV and alarms, with a
   * stable bookmark while none changed. Local workerd isn't that backend. */
  bookmarks?: boolean
}

export type BackupBill = {
  op: BackupAsk['op']
  rowsRead: number
  rowsWritten: number
  kvRead: number
  requests: number
  elapsedMs: number
}

export let BOOKMARK_HEADER: string = 'x-yak-backup-bookmark'
export let BACKUP_METHOD: string = 'backupStorage'

let kept = (kv: NonNullable<BackupStorage['kv']>, read: (n: number) => void) =>
  backupValues(function* () {
    let after: string | undefined
    while (true) {
      let page = kv.list({ limit: 16, startAfter: after })
      read(page.size)
      yield* page
      if (page.size < 16) return
      after = [...page.keys()].at(-1)
    }
  }())

let sideAt = (
  s: BackupStorage,
  read: (n: number) => void,
): Promise<BackupSide> => {
  if (!s.kv) throw new Error('synchronous KV is unavailable')
  // A directory cut naming a departure must not back up a handoff marker or
  // a cleared source in place of the store. Retry the whole directory cut.
  let kv = kept(s.kv, read)
  if (
    kv.some(([key, value]) =>
      value &&
      ['relocated', 'relocating', 'arriving', 'moving'].includes(key)
    )
  ) {
    throw new Error('store is moving or has moved since the directory cut')
  }
  // SQLite-backed storage samples the alarm synchronously at invocation.
  // Only delivery of that value to JS is async. Call inside snapshot's cut.
  return s.getAlarm().then((alarm) => ({ format: 1, kv, alarm }))
}

/** Remove interrupted work on an opted-in host's first ordinary call, or
 * expired work on a natural alarm. Never schedules an alarm of its own. */
export let cleanBackup = (s: BackupStorage, first: boolean): void => {
  let sql = freely(s)
  s.transactionSync(() => first ? swept(sql) : expired(sql))
}

/** The RPC implementation, also usable with in-process storage. No trusted
 * input other than the private namespace binding is admitted to this method. */
export let objectBackup = async (
  s: BackupStorage,
  ask: BackupAsk,
  options: { bounds?: Partial<Bounds>; bill?: (bill: BackupBill) => void } = {},
): Promise<Response> => {
  let bill = { op: ask.op, rowsRead: 0, rowsWritten: 0, kvRead: 0, requests: 1 }
  let began = performance.now(), reported = false
  let report = () => {
    if (reported) return
    reported = true
    options.bill?.({ ...bill, elapsedMs: performance.now() - began })
  }
  let measure = (
    { rowsRead, rowsWritten }: Pick<BackupBill, 'rowsRead' | 'rowsWritten'>,
  ) => {
    bill.rowsRead += rowsRead
    bill.rowsWritten += rowsWritten
  }
  let mark = () =>
    ask.bookmarks ? currentBookmark(s) : Promise.resolve(undefined)
  let headers = (revision?: string) => ({
    ...revision ? { [BOOKMARK_HEADER]: revision } : {},
    'content-type': 'application/x-ndjson',
  })
  try {
    let before = await mark()
    if (ask.op === 'bookmark') {
      report()
      return new Response(null, { status: 204, headers: headers(before) })
    }
    let after: Promise<string | undefined> | undefined
    let take = await snapshot(driver(s, measure), {
      bounds: options.bounds,
      cleanup: freely(s, measure),
      outside: () => sideAt(s, (n) => bill.kvRead += n),
      finished: (whole) => {
        // A paged cut writes housekeeping of its own. Equal bookmarks before
        // and after it cannot prove a quiet source; never label it reusable.
        if (whole) after = mark()
      },
    })
    if (!take.body) throw new Error(take.refused)
    let revision = after && await after
    return new Response(reportedBody(take.body, report), {
      headers: headers(revision === before ? revision : undefined),
    })
  } catch (error) {
    report()
    return Response.json({
      refused: error instanceof Error ? error.message : String(error),
    }, { status: 409 })
  }
}

let reportedBody = (
  body: ReadableStream<Uint8Array>,
  report: () => void,
): ReadableStream<Uint8Array> => {
  let read = body.getReader()
  return new ReadableStream({
    async pull(to) {
      try {
        let next = await read.read()
        if (!next.done) return to.enqueue(next.value)
        to.close()
        report()
      } catch (error) {
        report()
        throw error
      }
    },
    async cancel(reason) {
      try {
        await read.cancel(reason)
      } finally {
        report()
      }
    },
  }, { highWaterMark: 0 })
}
