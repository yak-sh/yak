// A watch a store refused in its own words, the page's code wrong about them (an
// unknown word, a line that does not parse), filed as the app's break the way
// its query door files the same line (@yaks/tracker/app-breaks).
//
// An app's pages open a socket to its store through its door's `/api/ws`; a
// person's tab reaches it too, but asks it only words it declares, a word none
// of its stores declares refused by the reach (@yaks/reach `speakers`). So a
// word refused here is the page's, once the app has a page: before its first
// release only a draft's preview has one, on its `branch`, and a watch of main
// is some other caller's to read. Any other refusal stays the caller's; a
// failure of ours was already reported (@yaks/api `fault`).
import { status } from '@yaks/graph/errors'
import { type Shown, shownVersion } from './app-recovery.ts'

/** A refused watch as the app's break log takes it. */
export type RefusedWatch = {
  request: string
  version: number | null
  message: string
  mistake: true
}

/** What a store lends the filing of its refused watches. */
export type RefusedWatchHost<At extends { app: { version?: number | null } }> =
  {
    /** the app the store holds */
    app: () => string | null
    /** the line as the page wrote it */
    original: (line: string) => string
    /** where an app stands in the directory */
    at: (app: string) => Promise<At | null | undefined>
    /** what the preview on a branch shows: its draft */
    shown: (branch: number) => Shown | undefined
    /** files a break */
    noted: (failure: RefusedWatch, at: At) => Promise<void>
    /** keeps the object running until work ends */
    keep: (work: Promise<unknown>) => void
    /** told of a filing that failed */
    failed: (error: unknown) => unknown
  }

/** Files the watches one store object refuses. A page asks the same watch again
 * on every reconnect, and its mistake is one break. */
export let refusedWatch = <At extends { app: { version?: number | null } }>(
  host: RefusedWatchHost<At>,
): (error: unknown, held: string, branch?: number) => void => {
  let filed = new Set<string>()
  return (error, held, branch) => {
    let app = host.app()
    let query = host.original(held)
    if (!app || status(error) != 400) return
    let message = error instanceof Error ? error.message : String(error)
    // A preview's refusal and the live app's are two breaks.
    let key = `${branch ?? ''}\n${query}\n${message}`
    if (filed.has(key) || filed.size >= 100) return
    filed.add(key)
    let file = async () => {
      let at = await host.at(app)
      if (!at) return
      if (!at.app.version && branch == null) {
        // Its first release may ask the same watch, and that one is filed.
        filed.delete(key)
        return
      }
      // A preview's page is its draft's, not the live release's.
      let shows = branch == null ? undefined : host.shown(branch)
      await host.noted({
        request: `subscribe ${query}`,
        version: shows ? shownVersion(shows) : at.app.version ?? null,
        message,
        mistake: true,
      }, shows ? { ...at, app: { ...at.app, shows } } : at)
    }
    host.keep(file().catch(host.failed))
  }
}
