// Releases made again (@yaks/release/remake), over this Worker's directory and
// what it lends a release.
import { copyOf } from '@yaks/directory/directory-copy'
import { remaking } from '@yaks/release/remake'
import * as dirPart from './directory.ts'
import { directory } from './directory.ts'
import { bound, type Env } from './env.ts'
import { releaseHost } from './release-host.ts'
import { meta } from './speaks.ts'
import { waits } from '@yaks/directory/maintenance'

export type { Remake } from '@yaks/release/effects'

export let { ask, remade, answering } = remaking<Env>({
  rows: (env) => meta(env),
  directory: (env) =>
    directory(bound(env.DIRECTORY, dirPart.fetch, env), {
      copy: copyOf(env),
      time: env.CLOCK,
    }),
  releasing: (env, dir) => releaseHost({ env, dir, person: '' }),
  waits: (error) => waits(error),
})
