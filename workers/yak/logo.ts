// What this Worker lends a space's logo (@yaks/blob/space-logo): its bucket,
// Images, the space's file room and the directory. The Settings form and
// space_set share the writer.
import {
  keepLogo,
  type LogoInput,
  type LogoSize,
  openLogo,
  resizing,
} from '@yaks/blob/space-logo'
import { caught, outside } from '@yaks/workerd/defects'
import type { directory } from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { r2RawObjects } from '@yaks/platform/bucket'
import { refuse } from '@yaks/tools/arguments'
import { fullFiles } from './usage.ts'

let thumbnail = (env: Env) => resizing(env.IMAGES, caught, outside(env.CLOCK))

export let logoed = async (
  env: Env,
  dir: ReturnType<typeof directory>,
  space: Space,
  input: LogoInput | null,
  headers: Record<string, string>,
): Promise<string | undefined> => {
  let logo = input && await keepLogo(
    r2RawObjects(env.BLOBS),
    space.store,
    input,
    thumbnail(env),
    async (object) => {
      let full = await fullFiles(env, space, [object])
      if (full) throw refuse('space_full', full)
    },
  )
  if (typeof logo == 'string') return logo
  await dir.badge(space, logo, headers)
}

export let logoImage = (env: Env, space: Space, sha: string, size?: LogoSize) =>
  space.logo?.sha == sha
    ? openLogo(
      r2RawObjects(env.BLOBS),
      space.store,
      space.logo,
      thumbnail(env),
      size,
    )
    : null
