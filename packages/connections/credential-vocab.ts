// The declaration of ./credential-tools.ts, plugin `yak/credentials`'s.
import type { VocabDoc } from '@yaks/vocab'
import credentialJson from './vocab/credential.vocab.json' with { type: 'json' }

export let docs: VocabDoc[] = [credentialJson as VocabDoc]
