// The post metadata and publication mark, shared by blog app stores.
import type { VocabDoc } from '@yaks/vocab'
import schema from './vocab.json' with { type: 'json' }

export let docs: VocabDoc[] = [schema as VocabDoc]
