// The words this Worker's stores speak (@yaks/platform/store-words), over its
// configured plugins and the vocabularies its generated loader holds.
import { storesOf, type StoreWords } from '@yaks/platform/store-words'
import { worker } from './config.ts'
import { vocabFacets } from './load.ts'
export {
  appsDoc,
  classificationDoc,
  exceptionDoc,
  kernelDoc,
} from '@yaks/platform/app-vocab'
export { directoryDoc } from '@yaks/directory/directory-vocab'
export type { StoreKind } from '@yaks/platform/store-words'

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
