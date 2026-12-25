// A verified writing instrument has one graph identity, independent of the
// credential's outside id. Existing graph identities stay fixed; opaque
// credential ids derive the same eid at every authenticated door.
import type { Actor } from '@yaks/graph/bundle'
import { identityEid, minted } from '@yaks/graph/identity'

export let instrumentEid = (via: string): string =>
  minted(via) ? via : identityEid('yak/instrument', [via])

export let instrumentActor = (actor: Actor | null | undefined): Actor | null =>
  actor
    ? { ...actor, ...actor.via ? { via: instrumentEid(actor.via) } : {} }
    : null

/** An agent writing for a person, a connector client or the CLI, is an actor
 * of its own (M-31958): one per person and agent name, so a stamp it leaves
 * says which agent and for whom, and never reads as the person's own act. */
export let agentEid = (person: string, name: string): string =>
  identityEid('yak/agent', [person, name])

/** The directory row an agent's stamps name: its name, and who it writes for. */
export let agentRow = (person: string, name: string): {
  entity: { eid: string }
  doc: { title: string }
  acts_for: { person: string }
} => ({
  entity: { eid: agentEid(person, name) },
  doc: { title: name },
  acts_for: { person },
})

/** The name of an agent whose client named nothing, which nobody can say
 * more of: its stamps read "an agent". */
export let UNNAMED = 'agent'

/**
 * What an agent row is called on a stamp: its name as the person's
 * connections say it (`agentCalled`), or null where its client
 * named nothing (`UNNAMED`).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(agentName(agentRow('p', 'Claude')), 'Claude')
 * assertEquals(agentName(agentRow('p', 'claude-code')), 'Claude Code')
 * assertEquals(agentName(agentRow('p', UNNAMED)), null)
 * assertEquals(agentName({}), null)
 * ```
 */
export let agentName = (row: object): string | null => {
  let title = (row as { doc?: { title?: unknown } }).doc?.title
  return typeof title == 'string' && title != UNNAMED
    ? agentCalled(undefined, title).name ?? null
    : null
}

/** The agents named by who they are, not by what they called themselves. */
export type Brand = 'chatgpt' | 'claude' | 'claude-code' | 'cursor'

// Each known agent's name.
let BRANDS: Record<Brand, { name: string }> = {
  chatgpt: { name: 'ChatGPT' },
  claude: { name: 'Claude' },
  'claude-code': { name: 'Claude Code' },
  cursor: { name: 'Cursor' },
}

let branded = (name = ''): Brand | undefined => {
  switch (name.trim().toLowerCase().replaceAll(/[-_]/g, ' ')) {
    case 'chatgpt':
      return 'chatgpt'
    case 'claude':
    case 'claude ai':
    case 'claude.ai':
    case 'claude desktop':
      return 'claude'
    case 'claude code':
      return 'claude-code'
    case 'cursor':
      return 'cursor'
  }
}

// The brand a callback's host names, or `local` for a client on the person's
// own machine, which can only be known by the name it gives.
let hosted = (uri: string | undefined): { brand?: Brand; local?: boolean } => {
  if (!uri) return { local: true }
  try {
    let url = new URL(uri)
    if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      return { local: true }
    }
    if (url.protocol == 'https:') {
      if (['chatgpt.com', 'chat.openai.com'].includes(url.hostname)) {
        return { brand: 'chatgpt' }
      }
      if (['claude.ai', 'claude.com'].includes(url.hostname)) {
        return { brand: 'claude' }
      }
    }
  } catch { /* An invalid callback cannot identify an agent. */ }
  return {}
}

/**
 * What an agent is called, as the person's connections name it, from what
 * its OAuth grant keeps: the host its callback returns to, else the name the
 * client gave itself (at consent, or at an MCP `initialize`). A known agent
 * is named by its brand; any other by its own name, or none.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(agentCalled('https://claude.ai/api/mcp/auth_callback'), { brand: 'claude', name: 'Claude' })
 * assertEquals(agentCalled(undefined, 'claude-code'), { brand: 'claude-code', name: 'Claude Code' })
 * assertEquals(agentCalled(undefined, ' Zed '), { name: 'Zed' })
 * assertEquals(agentCalled('https://example.com/cb'), {})
 * ```
 */
export let agentCalled = (
  redirect?: string,
  name?: string,
): { brand?: Brand; name?: string } => {
  let host = hosted(redirect)
  let brand = host.brand ?? (host.local ? branded(name) : undefined)
  if (brand) return { brand, name: BRANDS[brand].name }
  return name?.trim() ? { name: name.trim() } : {}
}
