// The tools that connect a person's MCP servers in a space, declared apart from
// ./vocab.ts: a host lists them only where it lends their reach
// (./space-tools.ts `Reach`).
import type { VocabDoc } from '@yaks/vocab'
import doc from './space.vocab.json' with { type: 'json' }

/** The declarations of ./space-tools.ts. */
export let docs: VocabDoc[] = [doc as VocabDoc]
