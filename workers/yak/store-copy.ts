// A store's file read out for the platform's admin a page at a time, so a
// migration is rehearsed on copies before it runs (`yak admin copy`): a
// space's Operator store, which its Builder's object holds (build.ts), or an
// app's store, which its Store object holds (graph.ts). A copy is what the
// file holds, every table under its own rowids (@yaks/durable-object's copy
// protocol), read while the store serves, so tables read at different
// moments; it rehearses a migration, it is no backup.
import type { Driver } from '@yaks/sql'
import { type CopyAsk, readCopy } from '@yaks/durable-object'

export type { CopyAsk as Asked } from '@yaks/durable-object'

/** The path an object answers a copy on, for the kernel alone. */
export let COPY = '/copy'

/** A plan or the pages a copy asks for, read while the object serves. */
export let copying = (sql: Driver, asked: CopyAsk): Response => {
  let answer = readCopy(sql, asked)
  if ('error' in answer) {
    return Response.json({ error: answer.error }, { status: answer.status })
  }
  return Response.json(answer)
}
