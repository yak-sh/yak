import { equal, test } from '@yaks/testing'
import * as io from '@yaks/file/io'
import { byStatus, load, write } from './kept.ts'

test('a store keeps a file not asked of while it is there', () => {
  let dir = io.makeTempDirSync()
  try {
    let store = `${dir}/store.json`, here = `${dir}/here.ts`
    io.writeTextFileSync(here, '')
    write({
      [here]: [1, 0, 0, 0, 'here'],
      [`${dir}/gone.ts`]: [2, 0, 0, 0, 'gone'],
    }, store)
    byStatus<string>(store).save(() => true)
    equal(Object.keys(load(store)), [here])
  } finally {
    io.removeSync(dir, { recursive: true })
  }
})
