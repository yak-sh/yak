// The component declaration, and nothing else: the module a server or a browser
// page imports at `@yaks/mcp-client/vocab`. It reaches no storage, no SQL and
// no runtime, so a browser tab loading this vocabulary loads nothing else.

import type { VocabDoc } from '@yaks/vocab'
import spaceJson from './space.vocab.json' with { type: 'json' }
import doc from './vocab.json' with { type: 'json' }
import manifest from './package.json' with { type: 'json' }

/** The `mcp_server` component: a server definition, persisted. */
export let mcpDoc: VocabDoc = doc

/** What this package is: its manifest's description, the one place it is
 * written, which a host stamps on each document here. */
export let description: string = manifest.description

/** Every document this plugin declares. */
export let docs: VocabDoc[] = [mcpDoc]

/** The tools that connect a person's MCP servers in a space (./space-tools.ts),
 * taken by name: they need the reach a host lends. */
export let named: VocabDoc[] = [spaceJson as VocabDoc]
