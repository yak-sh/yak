// A support thread's title (@yaks/operator/support-title), asked of this
// Worker's models.
import { listPrice } from '@yaks/model'
import { summarizeAsk } from '@yaks/operator/operator-update-title'
import { agents, operatorProviders } from './config.ts'
import type { Directory } from './directory.ts'
import type { Env } from './env.ts'
import { accounted } from './meter.ts'
import { keyed } from './platform-keys.ts'
import { platform, ready, served } from './providers.ts'
import { supportTitles } from '@yaks/operator/support-title'

/** What `words` ask, in a line, billed to the platform; empty where the model
 * said nothing. Each ask is a call of its own, since a call that failed
 * already holds its budget. */
export let summary = async (
  env: Env,
  dir: Pick<Directory, 'platform'>,
  words: string,
  person?: string,
): Promise<string> => {
  env = await keyed(env)
  // The cheap model of the first provider yaks.app holds a key for.
  let cheap = agents.free.find((c) => ready(env, c.provider, operatorProviders))
  if (!cheap) throw new Error('no model provider holds a key')
  let ask = accounted(
    env,
    () => dir.platform(),
    served(env, () => platform(env), operatorProviders)[cheap.provider],
    () => Promise.resolve(listPrice(cheap.model)),
    () => Promise.resolve({ visitor: person, person }),
    cheap.provider,
  )
  return await summarizeAsk(ask, cheap.model, words)
}

export let { entitle } = supportTitles<Env>({ summary })
