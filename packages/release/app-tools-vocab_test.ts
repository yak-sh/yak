import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { docs } from './app-tools-vocab.ts'

test('every limit an app tool names is filled into its words', () => {
  assertEquals(JSON.stringify(docs).match(/\{\{\w+\}\}/g), null)
})
