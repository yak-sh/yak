// The component and tool declarations, and nothing else: the module a server or
// a browser page imports at `@yaks/connections/vocab`. It reaches no storage,
// no vault and no runtime, so a browser tab loading this vocabulary loads
// nothing else.

import type { VocabDoc } from '@yaks/vocab'
import spaceJson from './space.vocab.json' with { type: 'json' }
import doc from './vocab.json' with { type: 'json' }
import credentialJson from './vocab/credential.vocab.json' with { type: 'json' }
import mailboxJson from './vocab/gmail-mailbox-tool.vocab.json' with {
  type: 'json',
}
import manifest from './package.json' with { type: 'json' }

/** `integration`, `connection`, the `uses` relation, and the two tools. */
export let connectionsDoc: VocabDoc = doc as VocabDoc

/** What this package is: its manifest's description, the one place it is
 * written, which a host stamps on each document here. */
export let description: string = manifest.description

/** Every document this plugin declares. */
export let docs: VocabDoc[] = [connectionsDoc]

/** The tools that work across a person's spaces (./space-tools.ts,
 * ./credential-tools.ts, ./gmail-mailbox-tool.ts), taken by name: they need the
 * reach a host lends. */
export let named: VocabDoc[] = [
  spaceJson as VocabDoc,
  credentialJson as VocabDoc,
  mailboxJson as VocabDoc,
]
