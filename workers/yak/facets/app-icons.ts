// What this Worker lends the drawing of an app's icon and splash
// (@yaks/serving/artwork-effects) and their backfill (@yaks/admin/app-icons).
import type { Handlers } from '@yaks/effects'
import { appIcons as backfill } from '@yaks/admin/app-icons'
import { BASE, namedBy } from '@yaks/model/app-models'
import {
  drawingIcons,
  drawingSplashes,
  released,
} from '@yaks/serving/artwork-effects'
import { hasInstallArtwork } from '@yaks/serving/installed-icons'
import { agents, operatorProviders } from '../config.ts'
import { type Directory, stamping } from '../directory.ts'
import type { Env } from '../env.ts'
import type { Stored } from '../graph.ts'
import { keyed } from '../platform-keys.ts'
import { platform, ready, served } from '../providers.ts'
import type { Who } from '@yaks/platform/caller'

// The first model an Operator would use that this Worker holds a key for.
let artist = async (store: Stored) => {
  let env = await keyed(store.env as Env)
  let models = served(env, () => platform(env), operatorProviders)
  let base = await namedBy(store.graph, BASE)
  let chosen = [...base ? [base] : [], ...agents.operator].find((
    { provider },
  ) => models[provider] && ready(env, provider, operatorProviders))
  if (!chosen) throw new Error('No hosted Operator model can draw an app icon')
  return { model: models[chosen.provider], name: chosen.model }
}

export let drawingArtwork = (store: Stored, dir: Directory): Handlers => {
  let host = {
    env: store.env as Env,
    dir,
    scope: () => store,
    now: () => store.now(),
    artist: () => artist(store),
  }
  return { ...drawingIcons(host), ...drawingSplashes(host) }
}

export let appIcons = (req: Request, env: Env, dir: Directory, who: Who) =>
  backfill(req, env, dir, who, {
    authored: ({ space, app }) => hasInstallArtwork(env, space, app),
    released,
    write: stamping(env),
  })
