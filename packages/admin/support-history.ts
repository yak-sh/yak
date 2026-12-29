import type { Graph } from '@yaks/graph'
import type { Host } from '@yaks/host'
import { correspondence } from '@yaks/mail/sent-local'
import { markOf, review, seal, seen } from '@yaks/mail/sent'
import { human } from '@yaks/id'

// A support write has two independent reviews: correspondence and the
// thread. The hosted door still owns the thread's concurrency check.
export let supportHistory = async (
  host: Pick<Host, 'correspondence'>,
  graph: Graph,
  handles: string[],
  draft: string,
  mark?: string,
): Promise<
  { review?: string; threadMark?: string; carry: (s: string) => string }
> => {
  let history = await correspondence(graph, handles, host)
  let [mail, threadMark] = mark?.split('_', 2) ?? []
  if (!history.rows.length) {
    return { threadMark: threadMark ?? mail, carry: (s) => s }
  }
  let carry = (s: string) =>
    s.replace(
      `seen="${markOf(s)}"`,
      `seen="${seal(history)}_${markOf(s)}"`,
    )
  return seen(history, mail)
    ? { threadMark, carry }
    : { review: review(history, draft, human(graph.vocab)), carry }
}
