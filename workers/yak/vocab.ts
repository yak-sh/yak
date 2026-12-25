// The words this Worker's stores speak (@yaks/store/store-words), over its
// configured plugins and the generated table of vocabularies (vocab-load.ts),
// which loads no other facet.
import { storesOf, type StoreWords } from '@yaks/store/store-words'
import { worker } from './config.ts'
import { vocabFacets } from './vocab-load.ts'
export {
  appsDoc,
  classificationDoc,
  exceptionDoc,
  kernelDoc,
} from '@yaks/platform/app-vocab'
export { directoryDoc } from '@yaks/directory/directory-vocab'
export type { StoreKind } from '@yaks/store/store-words'

export let {
  storeWords,
  lent,
  lentDocs,
  gone,
  coreDocs,
  platformDocs,
  gitDocs,
  groupLines,
  platformVocab,
  gitVocab,
  reserved,
  directoryAdvice,
  directoryWord,
  taught,
  grew,
  appDoc,
  unsaid,
  shapeOf,
  stated,
  unlent,
  unmixed,
  meant,
  appWords,
  appVocab,
}: StoreWords = storesOf({ stacks: worker.stacks, facets: vocabFacets })
