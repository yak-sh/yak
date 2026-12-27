// A new support thread's title and the letter to Shep that carries it
// (@yaks/feedback/support). Both wait on a model, so they are owed: the thread is kept and
// its sender answered at once under its first sentence, and `support_title`, a
// run yak-account takes (facets/directory-work.ts), then writes what the words
// ask as the title and sends the letter under it. A title that
// cannot be written is tried again, and after the last try the letter goes
// under the first sentence.
import { listPrice } from '@yaks/model'
import { summarizeAsk } from '@yaks/operator/operator-update-title'
import { KERNEL, type Meta } from '@yaks/store/meta'
import { line } from '@yaks/query'
import { caught } from '@yaks/workerd/defects'
import { agents, operatorProviders } from './config.ts'
import type { Directory } from './directory.ts'
import type { Env } from './env.ts'
import { accounted } from './meter.ts'
import { keyed } from './platform-keys.ts'
import { platform, ready, served } from './providers.ts'
import { letterEid, read, sending } from '@yaks/feedback/support'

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

/** Title the thread `eid` and send its letter, unless the letter was already
 * sent or the thread owes none. `last` says no later try will follow. */
export let entitle = async (
  env: Env,
  store: Pick<Meta, 'query' | 'apply'>,
  eid: string,
  dir: Pick<Directory, 'platform'>,
  last: () => boolean,
): Promise<void> => {
  let [letter] = await store.query(
    line`.entity.eid=${letterEid(eid)}&.mail&?deliver`,
  )
  let t = letter && !letter.deliver && await read(store, eid)
  if (!t) return
  let named = ''
  try {
    named = await summary(env, dir, t.words, t.person ?? undefined)
  } catch (error) {
    // Asked again, and reported only here, once nothing will ask again.
    if (!last()) {
      throw Object.assign(
        error instanceof Error ? error : new Error(String(error)),
        { retry: { after: 0 } },
      )
    }
    caught(
      new Error(`A support thread got no summarized title: ${error}`, {
        cause: error,
      }),
      { request: 'title the thread' },
    )
  }
  await store.apply(sending(eid, named || t.title), KERNEL)
}
