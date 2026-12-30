import { equal, test } from '@yaks/testing'
import { pack } from './file-read.ts'

let files: Record<string, Uint8Array<ArrayBuffer>> = {
  a: new Uint8Array([0, 255, 7]),
  big: new Uint8Array(9),
  b: new Uint8Array([1, 2, 3]),
  c: new Uint8Array([4]),
}
let open = (path: string) =>
  Promise.resolve(
    files[path]
      ? {
        size: files[path].byteLength,
        version: '',
        read: () => Promise.resolve(new Response(files[path]).body!),
      }
      : null,
  )
let read = await pack(['a', 'big', 'b', 'c', 'gone'], open, 8, 5)

test('several files read as bytes, naming each left out and why', () => {
  equal(read.files.map((f) => [f.path, f.base64]), [['a', 'AP8H'], [
    'c',
    'BA==',
  ]])
  equal(read.unread, [
    { path: 'big', why: 'large', size: 9 },
    { path: 'b', why: 'budget', size: 3 },
    { path: 'gone', why: 'missing' },
  ])
})
