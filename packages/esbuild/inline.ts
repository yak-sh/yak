import { transform, transformSync } from 'esbuild'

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

/** Pack a stylesheet without lowering its syntax or changing its cascade. */
export let compactStyle = (source: string): string =>
  transformSync(source, {
    loader: 'css',
    target: 'esnext',
    minifyWhitespace: true,
  }).code
