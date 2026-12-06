// The terminal's document for one test file: @yaks/tui's fake DOM, installed
// as `document` as the file loads, before anything renders, and put back once
// the file's tests have run, so a file loaded after it in the same runtime
// keeps the document it had.
import { cleanup } from '@yaks/testing'
import { install } from '@yaks/tui'

export let terminal = (): void => {
  let { free } = install()
  cleanup(free)
}
