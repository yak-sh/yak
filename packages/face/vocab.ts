import type { VocabDoc } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }
import manifest from './package.json' with { type: 'json' }

export let faceDoc: VocabDoc = doc as VocabDoc
export let docs: VocabDoc[] = [faceDoc]
export let description: string = manifest.description
