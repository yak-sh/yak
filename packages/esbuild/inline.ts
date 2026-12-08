import { transform } from 'esbuild'

/** Minify a function expression for embedding in an HTML script. */
export let inline = async (source: string): Promise<string> => {
  let assignment = 'globalThis.__yaks_inline='
  let { code } = await transform(`${assignment}(${source});`, {
    platform: 'browser',
    target: 'es2022',
    minify: true,
  })
  return code.trim().slice(assignment.length, -1)
}
