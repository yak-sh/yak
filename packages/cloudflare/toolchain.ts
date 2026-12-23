// A container's toolchain image, built explicitly when its Dockerfile changes.
// Worker deploys name its immutable registry tag and never build it.
import * as io from '@yaks/file/io'
import { imaged, type Run } from './image.ts'
import { createHash } from 'node:crypto'

/** The tag base/Dockerfile is pushed under: `base-` and 16 hex of its hash. */
export let tag = (dockerfile: string): string =>
  'base-' + createHash('sha256').update(dockerfile).digest('hex').slice(0, 16)

/** The image a Worker's wrangler.toml names. */
export let pinned = (toml: string): string | undefined =>
  /^image = "([^"]+)"$/m.exec(toml)?.[1]

/**
 * Provision the image of `root`'s base/Dockerfile before landing the pin its
 * wrangler.toml changes. A dry run
 * builds it and pushes nothing; Worker uploads never call this boundary.
 * `wrangler` is the argv prefix that runs this Worker's pinned wrangler.
 */
export let based = async (
  { root, wrangler, dry = false, go, has }: {
    root: string
    wrangler: string[]
    dry?: boolean
    go?: Run
    has?: (ref: string, password: string) => Promise<boolean>
  },
): Promise<string> => {
  let want = tag(await io.readTextFile(`${root}/base/Dockerfile`))
  let from = pinned(await io.readTextFile(`${root}/wrangler.toml`))
  if (!from?.endsWith(':' + want)) {
    throw new Error(
      `wrangler.toml names ${from}, but base/Dockerfile is ${want}`,
    )
  }
  return await imaged({
    wrangler,
    dry,
    go,
    has,
    ref: from,
    pull: true,
    context: `${root}/base`,
  })
}
