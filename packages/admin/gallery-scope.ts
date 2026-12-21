// Gallery tools borrow the platform account only for the submission named by
// a verified platform letter assigned to this helper.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { who } from '@yaks/graph/call'
import { line } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'

let INBOX = 'hello@bot.yak.sh'

let part = (row: Bundle | undefined, name: string): Comp | undefined =>
  row?.[name] as Comp | undefined

type Review = {
  space: string
  app: string
  submission: { eid: string; asked: string; version: number }
}

let reviewAt = (body: string): Review | undefined => {
  let footer = body.trimEnd().split('\n').at(-1)
  let found =
    /^Gallery submission: ([a-z0-9-]+)\/([a-z0-9-]+) (#[0-9a-f]{10}|[0-9a-f-]{36}) (\S+) v([1-9][0-9]*)$/
      .exec(footer ?? '')
  if (!found) return
  let [, space, app, eid, asked, v] = found
  return { space, app, submission: { eid, asked, version: Number(v) } }
}

export let galleryScope = async (
  graph: Pick<Graph, 'get' | 'read' | 'vocab'>,
  call: Bundle,
  letter: unknown,
): Promise<Review> => {
  let via = who(call)?.via
  if (via && typeof letter == 'string' && graph.vocab.comp('helping')) {
    let [session] = await graph.get([via], ['helping'])
    let project = part(session, 'helping')?.project
    if (typeof project == 'string') {
      let [row] = await graph.read(
        line`.entity.eid=${letter}&.mail.from=${INBOX}&.mail.to=${INBOX}&.mail.verified=true&.routine.project=${project}&.notified.via=${via}&?created&?doc`,
      )
      let target = part(row, 'mail')?.target
      if (typeof target == 'string' && part(row, 'created')?.by == target) {
        let [inbox] = await graph.get([target], ['filed'])
        if (part(inbox, 'filed')?.project == project) {
          let review = reviewAt(String(part(row, 'doc')?.body ?? ''))
          if (review) return review
        }
      }
    }
  }
  throw new CallError(
    'access',
    'Name the verified gallery submission letter assigned to this helper.',
  )
}
