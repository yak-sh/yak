import { equal, test } from '@yaks/testing'
import { SANDBOX_IMAGE } from '@yaks/platform/config'
import { pinned, tag } from '@yaks/cloudflare/toolchain'

let dockerfile = Deno.readTextFileSync(
  new URL('./base/Dockerfile', import.meta.url),
)
let configuration = Deno.readTextFileSync(
  new URL('./wrangler.toml', import.meta.url),
)
let image = pinned(configuration)!
test('the sandbox names the base its Dockerfile hashes to', () => {
  equal(image.split('/').at(-1), `yak-sandbox:${tag(dockerfile)}`)
})

test('the coder container names the image its Dockerfile hashes to', () => {
  let coder = Deno.readTextFileSync(
    new URL('./coder/Dockerfile', import.meta.url),
  )
  equal(
    pinned(configuration, 'yak-coder')!.split('/').at(-1),
    `yak-coder:${tag(coder)}`,
  )
})

test('a builder shell job is fingerprinted with the image the sandbox names', () => {
  equal(image.split(':').at(-1), SANDBOX_IMAGE)
})
