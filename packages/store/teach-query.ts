// Teach a refused query using the app's own vocabulary and dependencies.
import type { Host } from '@yaks/platform/host'
import type { Vocab, VocabDoc } from '@yaks/vocab'
import { appWordAdvice, inAppWords } from './app-words.ts'
import { componentsOf } from './manifest-words.ts'
import type { StoreWords } from './store-words.ts'

/** The app's manifest and advice at the release that answered the query. */
export type QueryTeaching = Pick<StoreWords, 'lentDocs' | 'taught'> & {
  env: Host
  directory: () => boolean
  manifest: () => VocabDoc
  released: () => boolean
}

// The read door's half of the graph's `teach`: `no component called recipe` is true and
// useless on its own, so the store that holds the vocabulary adds where a
// word of your own comes from, and which words the app declares. The
// directory says nothing of the kind — its callers are the kernel's own —
// and nor does a word no vocab.json can declare (`.$was`).
export let teachQuery = async (
  answer: Response,
  vocab: Vocab,
  host: QueryTeaching,
): Promise<Response> => {
  if (answer.status != 400 || host.directory()) {
    return answer
  }
  let said = await answer.json() as { error?: string; message?: string }
  let manifest = host.manifest()
  let own = [...new Set(componentsOf([manifest, ...host.lentDocs(manifest)]))]
    .sort()
  let message = inAppWords(
    said.message ?? '',
    own,
    (c) => vocab.props(c),
  )
  let help = host.taught(message, host.env, own, host.released())
  let advice = help == message && appWordAdvice(message)
  return Response.json({
    ...said,
    ...(said.message == null ? {} : { message: help }),
    ...(advice && advice.commands.length ? { commands: advice.commands } : {}),
  }, { status: answer.status, headers: answer.headers })
}
