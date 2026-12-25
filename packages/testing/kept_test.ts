import { equal, test } from '@yaks/testing'
import * as io from '@yaks/file/io'
import { byStatus, load, write } from './kept.ts'

test('a store written again keeps a file not asked of while it is there', () => {
  let dir = io.makeTempDirSync()
  try {
    let store = `${dir}/store.json`, here = `${dir}/here.ts`
    io.writeTextFileSync(here, '')
    write({
      [here]: [1, 0, 0, 0, 'here'],
      [`${dir}/gone.ts`]: [2, 0, 0, 0, 'gone'],
    }, store)
    // With nothing to write, no file is asked whether it is there.
    byStatus<string>(store).save(() => true)
    equal(Object.keys(load(store)).length, 2)
    let known = byStatus<string>(store)
    let read = `${dir}/read.ts`
    io.writeTextFileSync(read, '')
    // Read a moment after it was written, so its status is kept.
    let s = io.statSync(read)
    known.of(read, { ...s, ctime: new Date(0) }, () => 'read')
    known.save(() => true)
    equal(Object.keys(load(store)).sort(), [here, read])
  } finally {
    io.removeSync(dir, { recursive: true })
  }
})
