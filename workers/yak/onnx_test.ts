// The inference container's image holds every file of ours its server loads.
import { test } from '@yaks/testing'
import { images } from '@yaks/cloudflare/upload'
import { aura } from '../../packages/face/auraface.ts'
import { assertEquals } from '@std/assert'
import { fileURLToPath } from 'node:url'

let inferenceImage = () =>
  images(
    'workers/yak/onnx/wrangler.toml',
    fileURLToPath(new URL('../..', import.meta.url)),
  )

test('the inference image copies every module its server imports', () => {
  let held = inferenceImage()
  let missing: string[] = [], seen = new Set<string>()
  let load = (path: string) => {
    if (seen.has(path)) return
    seen.add(path)
    if (!held[path]) return void missing.push(path)
    if (!path.endsWith('.ts')) return
    // Node drops an `import type`; it loads what any other import names.
    let text = new TextDecoder().decode(held[path])
    for (
      let [, name] of text.matchAll(
        /^(?:import|export)\s(?!type\s)(?:[^'";]*?\sfrom\s)?'([^']+)'/gm,
      )
    ) {
      let [, own, sub = 'mod'] = name.match(/^@yaks\/(\w+)(?:\/(.+))?$/) ?? []
      if (own) load(`packages/${own}/${sub}.ts`)
      else if (name.startsWith('.')) {
        load(new URL(name, 'file:///' + path).pathname.slice(1))
      }
    }
  }
  load('packages/face/serve.ts')
  assertEquals(missing, [])
  assertEquals(seen.has('packages/fp/bites.ts'), true)
})

test('the image holds the recognition model in the pieces its reader joins, a layer each', () => {
  let text = new TextDecoder().decode(
    inferenceImage()['packages/onnx/Dockerfile'],
  )
  let layers = [...text.matchAll(/^COPY .*\/auraface\.onnx\.(\d) /gm)]
  assertEquals(
    layers.map(([, i]) => Number(i)),
    Array.from({ length: aura.pieces! }, (_, i) => i),
  )
  assertEquals(text.match(/\bsplit -n (\d+) /)?.[1], String(aura.pieces))
})
