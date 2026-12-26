import { imageNew as tool } from '@yaks/operator/operator-images'
import type { Space } from '@yaks/platform/directory-types'
import type { OperatorStore } from '@yaks/operator/operator-store'
import type { Tool } from '@yaks/session'
import { images, providing } from './config.ts'
import type { Env } from './env.ts'
import { accounted } from './meter.ts'
import { keepFile } from './channels-host.ts'
import { madeFiles } from '@yaks/operator/operator-kept'
import { platform, ready, served } from './providers.ts'
import { mediaRoom } from './usage.ts'

/** Lend the Operator's image tool the space's files and model budget. */
export let imageNew = (
  env: Env,
  space: Space,
  store: Pick<OperatorStore, 'g'>,
  person?: string,
): Tool => {
  let choices = images.filter(({ provider }) => ready(env, provider, providing))
  return tool({
    choices: choices.length ? choices : [images[0]],
    model: (provider, store) =>
      accounted(
        env,
        (dir) => dir.at(space.eid),
        served(env, () => ({ ...platform(env), store }), providing)[provider],
        undefined,
        () => Promise.resolve({ person }),
        provider,
      ),
    room: mediaRoom(env, space),
    keep: (name, mime, bytes) =>
      keepFile(env, space, name, mime, new Uint8Array(bytes)),
    show: (ctx, text, files) => madeFiles(store, ctx, text, files),
  })
}
