/**
 * The connector's addresses: `/mcp`, which any MCP client connects to, and one
 * of its own for each directory listing whose rules limit what its calls may
 * do. A listing's address is a path, so its OAuth resource metadata names
 * exactly the URL connected to, as Claude requires
 * (https://claude.com/docs/connectors/building/authentication).
 *
 * @module
 */
import { type Listing, LISTINGS } from './routes.ts'
import type { Withholds } from '@yaks/model'

/** The outputs a call to the connector at `path` may start no model for. The
 * same agent connected at `/mcp` is withheld nothing.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(withholdsOf('/mcp/claude')?.outputs, ['image', 'video', 'audio'])
 * assertEquals(withholdsOf('/mcp'), undefined)
 * ```
 */
export let withholdsOf = (path: string): Withholds | undefined =>
  LISTINGS.get(path)?.withholds

/** The limits of the listing at `path`: the tools it omits, and what its
 * instructions say of them. `/mcp` has none.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let omits = (name: string) => listingOf('/mcp/chatgpt').omits?.test(name)
 * assertEquals(['code_mode', 'face_match', 'app_deploy'].map(omits), [true, true, false])
 * assertEquals(listingOf('/mcp'), {})
 * ```
 */
export let listingOf = (path: string): Listing => LISTINGS.get(path) ?? {}

export { connectorPath } from './routes.ts'
