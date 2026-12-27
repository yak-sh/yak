// What an app's store spends past its windows, bought from its space's one
// budget at what Cloudflare charges for the rows (@yaks/durable-object `pays`):
// a person's import of their own rows is a cost their space pays, never a count
// that stops it, and only a space whose budget is spent stops its store, until
// the window ends. The directory refuses the spend (./meter-graph.ts
// `spending`), and says why. A store with no space to pay from (none bound, or
// its app not in the directory) stops at its windows, as every object does.
import type { Bundle } from '@yaks/graph'
import type { Directory } from '@yaks/platform/directory-client'
import { monthOf, rowDollars } from './meter.ts'

/** What a store lends the buying of its rows. */
export type RowsBoughtHost = {
  /** the app the store holds, or null where no directory is bound */
  app: () => string | null
  directory: () => Pick<Directory, 'appAt'>
  /** writes to the directory */
  write: (mutation: { entities: Bundle[] }) => Promise<unknown>
  now: () => number
  /** told of a failure that is not the budget's refusal */
  failed: (error: unknown) => unknown
}

/** Buys one store's rows from its space, answering `true` or why it may not. */
export let rowsBought = (
  host: RowsBoughtHost,
): (
  kind: 'read' | 'written',
  rows: number,
) => string | Promise<true | string> => {
  let buy = async (
    app: string,
    kind: 'read' | 'written',
    rows: number,
    unpaid: string,
  ): Promise<true | string> => {
    try {
      let found = await host.directory().appAt(app)
      if (!found) return unpaid
      await host.write({
        entities: [{
          entity: { eid: found.space.eid },
          spend: {
            month: monthOf(new Date(host.now())),
            models: rowDollars(kind, rows),
            source: 'storage',
            held: true,
          },
        }],
      })
      return true
    } catch (error) {
      let no = error as { name?: string; comp?: string; message?: string }
      if (no?.name == 'Refused' && no.comp == 'spend') return String(no.message)
      host.failed(error)
      throw error
    }
  }
  return (kind, rows) => {
    let app = host.app()
    let unpaid = `this store is past its ${kind} rows for now, ` +
      'and no space pays for more'
    return app ? buy(app, kind, rows, unpaid) : unpaid
  }
}
