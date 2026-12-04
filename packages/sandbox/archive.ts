import * as io from '@yaks/file/io'
import { command } from '@yaks/process/command'

let stat = (path: string) =>
  io.lstat(path).catch((error) => {
    if (!io.isNotFound(error)) throw error
  })

let run = async (program: string, args: string[]) => {
  let result = await command(program, {
    args,
    stdout: 'null',
    stderr: 'piped',
  }).output()
  if (!result.success) {
    throw new Error(
      `${program}: ${new TextDecoder().decode(result.stderr).trim()}`,
    )
  }
}

/** Move a stopped sandbox under its lifecycle lock. The complete destination
 * is published before the source is removed. A retry after publication
 * finishes removing the source, even if that removal was interrupted. */
export let transfer = async (source: string, into: string, id: string) => {
  let from = await stat(source)
  if (!from) return
  let to = `${into}/${id}`
  if (source == to) {
    throw new Error('Sandbox archive must be outside its checkout')
  }
  let parent = await io.stat(into)
  if (!await stat(to)) {
    if (from.dev == parent.dev) {
      await io.rename(source, to)
      return
    }
    let stage = `${into}/.transfer-${id}`
    await io.remove(stage, { recursive: true, force: true })
    try {
      await run('/bin/cp', ['-a', '--', source, stage])
      await io.rename(stage, to)
    } finally {
      await io.remove(stage, { recursive: true, force: true })
    }
  }
  await run('/bin/sync', ['-f', '--', to])
  await io.remove(source, { recursive: true })
}
