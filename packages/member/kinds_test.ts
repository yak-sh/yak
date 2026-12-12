// Each kind this package declares, written from its example into an empty
// graph, is named that kind.

import { test } from '@yaks/testing'
import { docDoc } from '@yaks/doc/vocab'
import { examplesAreTheirKinds } from '../ram/testing.ts'
import { memberDoc, memberKeywords } from './vocab.ts'

test('each example is the kind it illustrates', () => {
  examplesAreTheirKinds([memberDoc, docDoc], [memberKeywords])
})
