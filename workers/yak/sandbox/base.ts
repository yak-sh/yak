#!/usr/bin/env -S deno run -A
// Provision the sandboxes' images, base/Dockerfile and coder/Dockerfile, before
// landing the pins wrangler.toml names (@yaks/cloudflare/toolchain).
import { based } from '@yaks/cloudflare/toolchain'
import { WRANGLER } from '@yaks/cloudflare/wrangler'
import * as system from '@yaks/process/system'
import { fileURLToPath } from 'node:url'

for (let [dir, repo] of [['base', 'yak-sandbox'], ['coder', 'yak-coder']]) {
  console.log(
    await based({
      root: fileURLToPath(new URL('.', import.meta.url)).replace(/\/$/, ''),
      dir,
      repo,
      wrangler: WRANGLER,
      dry: system.args.includes('--dry-run'),
    }),
  )
}
