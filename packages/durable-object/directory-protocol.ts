// The directory transport's revision, repair and batch markers.
import { evicted, looped, opaque } from './resets.ts'

// What the runtime fails a call into the copy with while a deploy moves it.
// `begin` is sent again too: one whose answer was lost leaves a fence the
// next one supersedes, and the write commits under the newer revision. A
// copy still moving after `backoff`'s pauses fails the write, which commits
// nothing without its fence. A call refused as too deep (`looped`) never
// reached the copy: it took the depth of a request in flight beside the
// write, and is sent again the same way, once that request may have ended.
export let moving = (e: unknown): boolean =>
  evicted(e) || opaque(e) || looped(e)

/** Legacy header for a fill that needs the directory to mend a fence. */
export let MEND = 'x-yak-mend'
/** The directory's serving-copy maintenance door. */
export let MEND_PATH = '/serving-copy/mend'
/** A cold or fenced signed read can outlast one full store retry sequence
 * (22.6 seconds of pauses plus the trips). */
export let FENCE_WAIT = 30_000
/** How long a read waits on the directory before asking the copy as well. A
 * far colo's healthy read takes 100 ms and more, so this sits beyond it: every
 * ask of the copy is trips of its own. Once a read of a request has gone this
 * long, the request's later reads ask at once. */
export let STALL = 250
/** How often a read the directory has not answered asks the copy again. */
export let LOOK = 1_000

/** Whether a request is a repair of the serving copy, which a fill makes after
 * its reader was answered. */
export let mending = (request: Request, url: URL): boolean =>
  request.method == 'POST' && url.pathname == MEND_PATH ||
  request.method == 'GET' && url.pathname == '/query' &&
    url.searchParams.get('mend') == '1'
