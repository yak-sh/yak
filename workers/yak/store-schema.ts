// The shapes this Worker's stores stand at (@yaks/store/store-schema), over its
// words and its directory's.
import { shapesOf } from '@yaks/store/store-schema'
import { directoryHistory } from '@yaks/directory/directory-config'
import { directoryDerived } from '@yaks/directory/directory-derived'
import { appWords, storeWords } from './vocab.ts'

export let shapeOf = shapesOf({
  storeWords,
  appWords,
  directory: { derived: directoryDerived, history: directoryHistory },
})
