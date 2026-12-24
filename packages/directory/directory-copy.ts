// Bind the directory transport to Worker request timing and reporting. The
// decision to use an anonymous page's copy belongs to the platform.
import {
  type Fetcher,
  gatherReads,
  readsAnswer as batchAnswer,
} from '@yaks/api/read-batches'
import { reset } from '@yaks/durable-object/door'
import { MEND } from '@yaks/durable-object/directory-copy'
import { PAGE_ROUTE } from '@yaks/platform/regional-route'
export { EPOCH, type ReadAnswer, READS } from '@yaks/api/read-batches'
import {
  type Confirmed,
  type DirectoryCopies,
  directoryCopies,
  directoryFences,
  type DirectoryIO,
  type DirectoryReads,
  directoryReads,
  type FenceTurns,
  type ServingDirectoryOptions as ReadOptions,
} from '@yaks/durable-object/directory-copy'
import { background, defect, invocationKey } from '@yaks/workerd/defects'
import { apart, elapsed, spanned } from '@yaks/workerd/hops'
import { waiting } from '@yaks/workerd/waits'
import { setImmediate } from 'node:timers'
import { cookieValue, HOST_COOKIE } from '@yaks/platform/cookie'
import type { Region, RegionalDoor } from '@yaks/platform/regional-route'

export {
  COPY,
  FENCE_WAIT,
  type Filled,
  FORMER,
  LOOK,
  LOWERED,
  MEND,
  MEND_PATH,
  RAISING,
  regionalOf,
  type ServingCopies,
  type ServingCopyDoor,
  STALL,
  Unfenced,
} from '@yaks/durable-object/directory-copy'
export { REFILL } from '@yaks/durable-object/directory-copy'
export type { Confirmed, FenceTurns } from '@yaks/durable-object/directory-copy'

// A microtask would only see the first caller. A task sees all the continuations
// that resume in this turn after a shared answer.
let io: DirectoryIO = {
  apart,
  background,
  defect,
  elapsed,
  invocationKey,
  spanned,
  waiting,
  turn: () => new Promise<void>((go) => void setImmediate(go)),
}
let copies = directoryCopies(io)
export let gathered: (via: Fetcher) => Fetcher = gatherReads({
  ...io,
  direct: (req) => req.headers.has(MEND) || req.headers.has(PAGE_ROUTE),
})
export let readsAnswer = (lines: Response[]): Promise<Response> =>
  batchAnswer(lines, reset)
let reads = directoryReads(io, gathered)
export let copyOf: DirectoryCopies['copyOf'] = copies.copyOf
export let appCopyOf: DirectoryCopies['appCopyOf'] = copies.appCopyOf
export let handover: DirectoryCopies['handover'] = copies.handover
export let fenceTurns: (memory?: Confirmed) => FenceTurns = directoryFences(io)
export let publicDirectory: DirectoryReads['publicDirectory'] =
  reads.publicDirectory
export let signedDirectory: DirectoryReads['signedDirectory'] =
  reads.signedDirectory
export type ServingDirectoryOptions = ReadOptions & {
  regional?: { region: Region; door: RegionalDoor; spaces?: string }
}
export let servingDirectory: (
  via: Fetcher,
  options?: ServingDirectoryOptions,
) => ReturnType<DirectoryReads['servingDirectory']> = reads.servingDirectory

// This only excludes a possible identity; it grants no standing. A browser
// seal has no person. Signature verification still happens at the ordinary
// session door; malformed/unknown cookies conservatively take that door.
export let possiblePerson = (req: Request): boolean => {
  let header = req.headers.get('cookie')
  if (!header) return false
  let token = cookieValue(header, HOST_COOKIE) ?? cookieValue(header)
  if (!token) return false
  try {
    let part = token.split('.')[0]
    let value = JSON.parse(atob(part.replaceAll('-', '+').replaceAll('_', '/')))
    return typeof value != 'object' || value == null || 'person' in value
  } catch {
    return true
  }
}

/** Public-only rendering, never a cookie's standing. */
export let anonymousRead = (req: Request): boolean =>
  (req.method == 'GET' || req.method == 'HEAD') &&
  !possiblePerson(req) &&
  !['authorization', 'upgrade', 'x-yak-caller'].some((h) => req.headers.has(h))

export let anonymousPage = (req: Request): boolean =>
  anonymousRead(req) &&
  !/\/(?:api|_web)(?:\/|$)|\/~/.test(new URL(req.url).pathname)
