import { equal, test, throws } from '@yaks/testing'
import * as io from './io.ts'
import { memory } from './memory.ts'

let at = memory({ 'a/one.txt': 'abc' })

test('files in memory are read, listed, renamed and removed like files', async () => {
  let path = `${at}/a/one.txt`
  io.writeTextFileSync(path, 'def', { append: true })
  equal(await io.readTextFile(path), 'abcdef')
  equal(io.tailTextSync(path, 3), { text: 'def', truncated: true })
  {
    using file = await io.open(path)
    await file.seek(2, io.SeekMode.Start)
    let bytes = new Uint8Array(2)
    equal(await file.read(bytes), 2)
    equal(new TextDecoder().decode(bytes), 'cd')
  }
  await io.rename(path, `${at}/two.txt`)
  equal(
    (await Array.fromAsync(io.readDir(at))).map((e) => [e.name, e.isFile]),
    [['a', false], ['two.txt', true]],
  )
  io.utimeSync(`${at}/two.txt`, 1, 1)
  equal(io.statSync(`${at}/two.txt`).mtime?.getTime(), 1000)
  io.removeSync(at, { recursive: true })
  throws(() => io.readTextFileSync(`${at}/two.txt`))
})

test('a link is followed where a file is read and kept where it is named', () => {
  let dir = memory({ 'kept/a.txt': 'abc' })
  io.symlinkSync(`${dir}/kept`, `${dir}/link`)
  equal(io.readTextFileSync(`${dir}/link/a.txt`), 'abc')
  equal(io.lstatSync(`${dir}/link`).isSymlink, true)
  equal(io.statSync(`${dir}/link`).isDirectory, true)
  equal(io.realPathSync(`${dir}/link/a.txt`), `${dir}/kept/a.txt`)
  io.removeSync(`${dir}/link`)
  equal(io.readTextFileSync(`${dir}/kept/a.txt`), 'abc')
})
