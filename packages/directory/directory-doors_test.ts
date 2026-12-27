import { answering } from '@yaks/api/routed'
import { equal, test } from '@yaks/testing'
import { directoryDoors, type DirectoryDoorsHost } from './directory-doors.ts'

let doors = (directory: boolean) =>
  directoryDoors({
    directory: () => directory,
    eids: () => new Response('eids'),
    kernel: () => ({ book: (rows: unknown) => rows }),
  } as unknown as DirectoryDoorsHost)

let ask = (path: string, kernel = true) =>
  new Request(`http://store${path}`, {
    method: 'POST',
    headers: kernel ? { 'x-yak-kernel': '1' } : {},
    body: '[]',
  })

test('the directory answers its doors to the kernel alone', async () => {
  let on = doors(true)
  equal(await (await answering(on, ask('/eids')))?.text(), 'eids')
  equal((await answering(on, ask('/eids', false)))?.status, 404)
  equal(await (await answering(on, ask('/book')))?.json(), [])
  equal(await answering(on, ask('/book', false)), null)
})

test('an app store has no directory doors', async () => {
  let on = doors(false)
  equal((await answering(on, ask('/eids')))?.status, 404)
  equal((await answering(on, ask('/used')))?.status, 404)
  equal(await answering(on, ask('/book')), null)
})
