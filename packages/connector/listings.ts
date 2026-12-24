/**
 * The connector's addresses: `/mcp`, which any MCP client connects to, and one
 * of its own for each directory listing whose rules limit what its calls may
 * do. A listing's address is a path, so its OAuth resource metadata names
 * exactly the URL connected to, as Claude requires
 * (https://claude.com/docs/connectors/building/authentication).
 *
 * @module
 */
import { type Listing, LISTINGS } from '@yaks/platform/routes'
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

type Listed = { name?: string; description?: string; inputSchema?: unknown }

/** The tools a listing offers, each described and asked for as it allows.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let tool: { name: string; description: string; inputSchema: unknown } = {
 *   name: 'sell',
 *   description: 'Offer it. A buyer pays first.',
 *   inputSchema: { properties: { app: {}, price: {} } },
 * }
 * let limits = { omits: /^buy$/, unsaid: /buyer/, unasked: { sell: ['price'] } }
 * assertEquals(offeredBy(limits, [tool, { ...tool, name: 'buy' }]), [{
 *   name: 'sell',
 *   description: 'Offer it.',
 *   inputSchema: { properties: { app: {} } },
 * }])
 * ```
 */
export let offeredBy = <T extends Listed>(
  { omits, unsaid, unasked, descriptions }: Listing,
  tools: T[],
): T[] =>
  tools.filter((t) => !omits?.test(t.name ?? '')).map((t) => {
    let args = unasked?.[t.name ?? '']
    let description = descriptions?.[t.name ?? ''] ?? t.description
    let wordy = unsaid?.test(description ?? '')
    if (!args && !wordy && description == t.description) return t
    let schema = t.inputSchema as { properties?: Record<string, unknown> }
    return {
      ...t,
      ...wordy
        ? {
          description: description!.split(/(?<=[.!?]) +/)
            .filter((said) => !unsaid!.test(said)).join(' '),
        }
        : { description },
      ...args
        ? {
          inputSchema: {
            ...schema,
            properties: Object.fromEntries(
              Object.entries(schema.properties ?? {})
                .filter(([name]) => !args.includes(name)),
            ),
          },
        }
        : {},
    }
  })

export { connectorPath } from '@yaks/platform/routes'
