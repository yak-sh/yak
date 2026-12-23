// The sandbox toolchain image, built explicitly when its Dockerfile changes.
// Worker deploys name its immutable registry tag and never build it. The CLI
// workspace is a Worker asset, downloaded by sandbox/launch.ts on first use.

import * as io from '@yaks/file/io'
import * as system from '@yaks/process/system'
import { imaged, type Run } from '@yaks/cloudflare/image'
import { WRANGLER } from '@yaks/cloudflare/wrangler'
import { createHash } from 'node:crypto'

let here = (name: string) => new URL(`./${name}`, import.meta.url)

/** The tag base/Dockerfile is pushed under: `base-` and 16 hex of its hash. */
export let tag = (dockerfile: string) =>
  'base-' + createHash('sha256').update(dockerfile).digest('hex').slice(0, 16)

/** The stable sandbox image named by the Worker config. */
export let pinned = (dockerfile: string) =>
  /^image = "([^"]+)"$/m.exec(dockerfile)?.[1]

/**
 * Provision the toolchain before landing a changed image pin. A dry run
 * builds it and pushes nothing; Worker uploads never call this boundary.
 * `wrangler` is the argv prefix that runs this Worker's pinned wrangler.
 */
export let based = async (
  { wrangler, dry = false, go, has }: {
    wrangler: string[]
    dry?: boolean
    go?: Run
    has?: (ref: string, password: string) => Promise<boolean>
  },
) => {
  let want = tag(await io.readTextFile(here('base/Dockerfile')))
  let from = pinned(await io.readTextFile(here('wrangler.toml')))
  if (!from?.endsWith(':' + want)) {
    throw new Error(
      `sandbox/wrangler.toml names ${from}, but base/Dockerfile is ${want}`,
    )
  }
  return await imaged({
    wrangler,
    dry,
    go,
    has,
    ref: from,
    pull: true,
    context: here('base').pathname,
  })
}

if (import.meta.main) {
  console.log(
    await based({ wrangler: WRANGLER, dry: system.args.includes('--dry-run') }),
  )
}
