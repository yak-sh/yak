/**
 * The connector's addresses: `/mcp`, which any MCP client connects to, and one
 * of its own for each directory listing whose rules limit what its calls may
 * do. A listing's address is a path, so its OAuth resource metadata names
 * exactly the URL connected to, as Claude requires
 * (https://claude.com/docs/connectors/building/authentication).
 *
 * @module
 */
import type { Withholds } from '@yaks/model'

// Each listing's path, and the outputs calls to it may start no model for.
// Claude's directory takes no connector that generates images, video or audio
// (https://claude.com/docs/connectors/building/review-criteria).
let LISTINGS = new Map<string, Withholds>([
  ['/mcp/claude', {
    outputs: ['image', 'video', 'audio'],
    why:
      'Images, video and audio cannot be generated through this connector. ' +
      'The person can do it on yaks.app, in their app or by asking their ' +
      'Operator there.',
  }],
])

/** Whether the connector answers at `path`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(['/mcp', '/mcp/claude', '/mcp/other'].map(connectorPath), [true, true, false])
 * ```
 */
export let connectorPath = (path: string): boolean =>
  path == '/mcp' || LISTINGS.has(path)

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
  LISTINGS.get(path)
