// A published release keeps the code its accepted work runs on.
import { equal, test, throws } from '@yaks/testing'
import { activated, fingerprint, reusable } from './release.ts'

let needs = { binding: 'KERNEL', service: 'yak', entrypoint: 'ModelHost' }
let reused = (hash: string, versions: Parameters<typeof reusable>[1]) =>
  reusable(hash, versions, 'model-bundle')

test('a published executor release can only reuse its immutable bundle', async () => {
  let hash = 'a'.repeat(64)
  equal(reused(hash, []), false)
  equal(
    reused(hash, [{
      annotations: { 'workers/message': `model-bundle:${hash}` },
    }]),
    true,
  )
  await throws(() =>
    reused('b'.repeat(64), [{
      annotations: { 'workers/message': `model-bundle:${hash}` },
    }])
  )
  await throws(() => reused(hash, [{}]))
  let version = (bundle: string, created_on: string) => ({
    annotations: { 'workers/message': `model-bundle:${bundle}` },
    metadata: { created_on },
  })
  let finished = [
    version('b'.repeat(64), '2026-12-10T14:47:14Z'),
    version(hash, '2026-12-10T14:48:35Z'),
  ]
  equal(reused(hash, finished), true)
  await throws(() => reused('b'.repeat(64), finished))
})

test('an executor cannot be published before its receipt host is bound', async () => {
  for (
    let services of [undefined, [], [{ binding: 'KERNEL', service: 'yak' }]]
  ) {
    await throws(() => activated({ services }, needs), 'ModelHost')
  }
  activated({
    services: [{ binding: 'KERNEL', service: 'yak', entrypoint: 'ModelHost' }],
  }, needs)
})

test('a bundle hashes the same wherever wrangler wrote it', async () => {
  let root = await Deno.makeTempDir()
  await Deno.writeTextFile(`${root}/wrangler.toml`, 'name = "model-v1"')
  let bundle = async (dir: string, js = 'run()') => {
    let at = await Deno.makeTempDir()
    await Deno.writeTextFile(`${at}/index.js`, js)
    await Deno.writeTextFile(`${at}/README.md`, `Bundled into ${dir}`)
    await Deno.writeTextFile(`${at}/index.js.map`, `{"sourceRoot":"${dir}"}`)
    try {
      return await fingerprint(at, root)
    } finally {
      await Deno.remove(at, { recursive: true })
    }
  }
  equal(await bundle('/tmp/a'), await bundle('/tmp/b'))
  equal(await bundle('/tmp/a') == await bundle('/tmp/a', 'other()'), false)
  await Deno.remove(root, { recursive: true })
})
