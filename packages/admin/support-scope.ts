import { type Bundle, type Comp, type Graph, minted } from '@yaks/graph'
import { who } from '@yaks/graph/call'
import { SHORT, short } from '@yaks/id'
import { line } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'

export let INBOX: string = 'feedback@bot.yak.sh'
export let SENDER: string = 'hello@bot.yak.sh'

/** The platform appends its own thread reference after the visitor's words. */
export let footerThread = (body: string): string | undefined => {
  let last = [...body.matchAll(/^thread `?([^\s`]+)`?$/gm)].at(-1)?.[1]
  return last && (minted(last) || SHORT.test(last)) ? last : undefined
}

/** A helper can work only the threads its verified platform letters name. */
export let supportScope = async (
  graph: Pick<Graph, 'get' | 'read' | 'vocab'>,
  call: Bundle,
  thread: string | undefined,
  filesOrLinks: boolean,
): Promise<boolean> => {
  let session = who(call)?.via
  if (!session || !graph.vocab.comp('helping')) return false
  let [row] = await graph.get([session], ['helping'])
  let project = (row?.helping as Comp | undefined)?.project
  if (typeof project != 'string') return false
  if (thread && !filesOrLinks) {
    let letters = await graph.read(
      line`.mail.from=${SENDER}&.mail.to=${INBOX}&.mail.verified=true&.routine.project=${project}&.notified.via=${session}&.fields=doc.body,created.by,mail.target.filed.project`,
    )
    let projects = new Map(letters.flatMap((row) => {
      let id = (row.filed as Comp | undefined)?.project
      return typeof id == 'string' ? [[row.entity.eid, id] as const] : []
    }))
    if (
      letters.some((letter) => {
        let from = (letter.created as Comp | undefined)?.by
        let target = (letter.mail as Comp | undefined)?.target
        if (
          !from || typeof target != 'string' || from != projects.get(target)
        ) {
          return false
        }
        let own = footerThread(
          String((letter.doc as Comp | undefined)?.body ?? ''),
        )
        return own && (own == thread || minted(own) && short(own) == thread)
      })
    ) return true
  }
  throw new CallError(
    'access',
    'Answer the support thread named in the feedback letter assigned to this helper.',
  )
}
