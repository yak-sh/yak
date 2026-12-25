// An app's child stack in this process, over a graph in memory: composed from
// what `release.json` says (./app-stack.ts), as `yak serve` composes the child
// a parent starts, with no socket and no parent.
import { compose, facet, type Role, type Served } from '@yaks/cli/host'
import * as disk from '@yaks/file/io'
import { mint } from '@yaks/graph/identity'
import type { Load } from '@yaks/host'
import { PLACED, type Placed, type Running, stack } from './app-stack.ts'

/** The app every child here holds, and the owner its parent vouches. */
export let APP: string = mint()
export let SPACE: string = mint()
export let OWNER: string = mint()

/** The release at `dir` as a child stack called `local/<slug>`. */
export let child = async (
  dir: string,
  roles: readonly Role[],
  more: Partial<Placed> = {},
  load: Load = facet,
  running?: Running,
): Promise<Served> => {
  let kept = await Deno.makeTempDir()
  let slug = disk.basename(dir)
  await disk.writeTextFile(
    disk.join(kept, PLACED),
    JSON.stringify({
      release: dir,
      app: { eid: APP, slug },
      space: { eid: SPACE, slug: 'local' },
      person: OWNER,
      ...more,
    }),
  )
  let { config, lent } = await stack(
    { name: `local/${slug}`, dir: kept, config: { db: ':memory:' } },
    running,
  )
  let host = await compose(config, roles, load, lent)
  let close = host.close
  host.close = async (code) => {
    await close(code)
    await Deno.remove(kept, { recursive: true })
  }
  return host
}
