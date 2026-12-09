import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { compiled } from './scripts.ts'

let fixture = fileURLToPath(new URL('./scripts_fixture.ts', import.meta.url))
let page = [
  "import { script } from '@yaks/ui/script'",
  "import { twice } from './scripts_fixture.ts'",
  'export let text = `(${script(twice)})(4)`',
].join('\n')

test('a script made of a function names what it likes, in a bundle that keeps names', async () => {
  let source = await compiled(fixture, page)
  let { outputFiles } = await build({
    stdin: { contents: source, loader: 'ts', resolveDir: '/' },
    bundle: true,
    write: false,
    format: 'esm',
    minify: true,
    keepNames: true,
    external: ['*'],
  })
  let { text } = await import(
    'data:text/javascript,' + encodeURIComponent(outputFiles[0].text)
  )
  assertEquals(new Function(`return ${text}`)(), 8)
})
