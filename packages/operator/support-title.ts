/**
 * A new support thread's title and the letter to Shep that carries it
 * (@yaks/feedback/support). Both wait on a model, so they are owed: the thread is kept and
 * its sender answered at once under its first sentence, and `support_title`, a
 * run yak-account takes (facets/directory-work.ts), then writes what the words
 * ask as the title and sends the letter under it. A title that
 * cannot be written is tried again, and after the last try the letter goes
 * under the first sentence.
 *
 * @module
 */
import type { Directory } from '@yaks/platform/directory-client'
import { KERNEL, type Meta } from '@yaks/store/meta'
import { line } from '@yaks/query'
import { caught } from '@yaks/workerd/defects'
import { letterEid, read, sending } from '@yaks/feedback/support'

/** What a host lends a thread's title. */
export type TitleHost<E> = {
  /** what `words` ask, in a line; empty where the model said nothing */
  summary: (
    env: E,
    dir: Pick<Directory, 'platform'>,
    words: string,
    person?: string,
  ) => Promise<string>
}

/** Titling a support thread, over what a host lends. */
export let supportTitles = <E>(
  host: TitleHost<E>,
): {
  entitle: (
    env: E,
    store: Pick<Meta, 'query' | 'apply'>,
    eid: string,
    dir: Pick<Directory, 'platform'>,
    last: () => boolean,
  ) => Promise<void>
} => {
  /** Title the thread `eid` and send its letter, unless the letter was already
   * sent or the thread owes none. `last` says no later try will follow. */
  let entitle = async (
    env: E,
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
      named = await host.summary(env, dir, t.words, t.person ?? undefined)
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

  return { entitle }
}
