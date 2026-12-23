#!/usr/bin/env -S deno run -A
// Provision the sandbox's toolchain image, base/Dockerfile, before landing the
// pin wrangler.toml names (@yaks/cloudflare/toolchain).
import { based } from '@yaks/cloudflare/toolchain'
import { WRANGLER } from '@yaks/cloudflare/wrangler'
import * as system from '@yaks/process/system'
import { fileURLToPath } from 'node:url'

console.log(
  await based({
    root: fileURLToPath(new URL('.', import.meta.url)).replace(/\/$/, ''),
    wrangler: WRANGLER,
    dry: system.args.includes('--dry-run'),
  }),
)
