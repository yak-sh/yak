// The two sides of an on-release.ts run, joined by pipes in this process as the
// runner's process joins them by stdin and stdout.
import { assertEquals, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import { drive, lines, type Make, serve } from './make.ts'

let pipe = () => {
  let { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  let writer = writable.getWriter()
  return {
    lines: lines(readable),
    send: (m: unknown) =>
      writer.write(new TextEncoder().encode(JSON.stringify(m) + '\n')),
    close: () => writer.close(),
  }
}

let run = async (make: Make, files: Record<string, number[]>) => {
  let down = pipe(), up = pipe()
  let child = serve(make, down.lines, up.send)
  try {
    return await drive(
      up.lines,
      down.send,
      (path) =>
        path in files
          ? Promise.resolve(new Uint8Array(files[path]))
          : Promise.reject(new Error(`no ${path}`)),
    )
  } finally {
    await child
    await down.close()
  }
}

test('a make is answered each file it asks for, at once, and returns what it made', async () => {
  let made = await run(async (have) => {
    let [a, b] = await Promise.all([have('a.png'), have('img/b.png')])
    return [{ path: 'out.png', bytes: new Uint8Array([...b, ...a]) }]
  }, { 'a.png': [1], 'img/b.png': [2, 3] })
  assertEquals(made, [{ path: 'out.png', bytes: new Uint8Array([2, 3, 1]) }])
})

test('a file the release lacks fails the make with its reason', async () => {
  await assertRejects(
    () =>
      run(async (have) => [{ path: 'x', bytes: await have('gone.png') }], {}),
    Error,
    'no gone.png',
  )
})
