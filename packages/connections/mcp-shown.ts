// A person's MCP server as a page shows it: types alone, so a browser loads
// them without the code that calls the server (./mcp.ts).

import type { CatalogEntry } from './connections-page.ts'

/** One server a person keeps, as their connections page shows it. `status`
 * is how its connection (`connection`) stands: `needed` while it holds no
 * credential, `broken` where the server refused the one it holds, else
 * `connected`; `open` where it asked for no credential yet, and `machine` for
 * one reached through a tunnel. */
export type Shown = {
  id: string
  name: string
  url: string
  /** the built integration this server belongs to, independent of its name */
  service?: CatalogEntry
  machine?: string
  enabled: boolean
  allow?: string[]
  header?: string
  /** the OAuth client it is signed in to as, where one was named for it */
  client?: string
  trashed: boolean
  /** whether it serves everyone the space's Operator works with */
  everyone: boolean
  status:
    | 'open'
    | 'machine'
    | 'needed'
    | 'connected'
    | 'broken'
    | 'unavailable'
  alternative?: { name: string; title: string }
  connection?: string
  /** whether its credential is a key the person gives, rather than a
   * sign-in; absent where it asked for neither */
  keyed?: boolean
}
