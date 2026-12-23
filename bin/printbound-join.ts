// The two steps by hand between a wide picture's two drawings: the canvas the
// second starts from, then the one picture they make (@yaks/print/join).
import { begun, join } from '@yaks/print/join'
import { png, raster } from '@yaks/print/mockup'
import { z } from 'zod'

let file = z.string().min(1), pixels = z.coerce.number().int().positive()
let open = async (path: string) => raster(await Deno.readFile(path))
let save = async (path: string, picture: Parameters<typeof png>[0]) =>
  await Deno.writeFile(path, png(picture), { createNew: true })

if (import.meta.main) {
  let [job, ...args] = Deno.args
  if (job == 'begin') {
    let [first, width, shared, out] = z.tuple([file, pixels, pixels, file])
      .parse(args)
    await save(out, begun(await open(first), width, shared))
  } else if (job == 'join') {
    let [first, second, width, out] = z.tuple([file, file, pixels, file])
      .parse(args)
    await save(out, join(await open(second), await open(first), width))
  } else {
    throw Error(
      'Expected begin FIRST LEFT SHARED OUT or join FIRST SECOND WIDTH OUT',
    )
  }
}
