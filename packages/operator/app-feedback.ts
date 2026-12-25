import { type Model, ModelError } from '@yaks/model'
import { appAnswer } from '@yaks/feedback/routing'
import type { Thread } from '@yaks/feedback/thread'

/** A short first answer from the Operator. The only context is what the
 * visitor can already read in their own support conversation. */
export let firstAnswer = async (
  forThread: (thread: Thread) => Promise<{ ask: Model; name: string }>,
  app: string,
  thread: Thread,
  message: string,
): Promise<string | undefined> => {
  let { instructions, text } = appAnswer(thread, app, message)
  let { ask, name } = await forThread(thread)
  try {
    let reply = await ask({
      model: name,
      effort: 'low',
      instructions,
      items: [{ kind: 'user', text }],
      tools: [],
      web: false,
      tokens: 384,
    })
    let words = reply.items.flatMap((item) =>
      item.kind == 'assistant' ? [item.text] : []
    ).join(' ').trim()
    if (!words) throw new Error('The Operator returned an empty feedback reply')
    return words
  } catch (error) {
    if (error instanceof ModelError && error.code == 'limit') return
    throw error
  }
}
