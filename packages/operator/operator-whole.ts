// The whole of a text of the Operator's that went cut to fit, at the short
// link it ends with (@yaks/phone `fitted`). The link names the row holding the
// words by its unguessable id, so whoever got the text reads the rest of it
// without signing in, until WHOLE_DAYS after the text was sent
// (./operator-sent.ts `wholeExpired`). Then the same address says the
// link has expired, and whom to ask.
import { type Clock, system } from '@yaks/fp'
import type { Comp, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { markdown } from '@yaks/ui/prose'
import type { Space } from '@yaks/platform/directory-types'
import { apex, type Host } from '@yaks/platform/host'
import { WHOLE_DAYS, wholeExpired } from './operator-sent.ts'
import { wholePath } from '@yaks/platform/routes'

/** What ends a cut text: where the words of row `eid` in `space`'s Operator
 * store are read whole, for as long as the link is open. */
export let wholeLine = (
  env: Host,
  space: { slug: string },
  eid: string,
): string => `All of it: https://${apex(env)}${wholePath(space.slug, eid)}`

/** The row keeping the text an Operator's answer `answer` went as. */
export let answerTextEid = (answer: string): string =>
  derivedEid(`operator-answer-text|${answer}`)

/** A text that left an Operator's store: its words, and when it left (ISO). */
export type Whole = { words: string; sent: string }

/** The whole of a text that left an Operator's store: the row's, once it has a
 * time it was sent or handed to a sender. Null for any other row, a text that
 * arrived among them, or one not sent yet. */
export let wholeOf = async (
  g: Pick<Graph, 'get'>,
  eid: string,
): Promise<Whole | null> => {
  let [row] = await g.get([eid])
  let sent = (row?.delivered as Comp | undefined)?.at ??
    (row?.deliver as Comp | undefined)?.tried
  return row?.text && typeof sent == 'string'
    ? { words: String((row.doc as Comp | undefined)?.body ?? ''), sent }
    : null
}

/** What a host lends the page of a cut text. */
export type WholeHost = {
  /** the space at an address, a renamed one's old address too */
  space: (slug: string) => Promise<Space | null>
  /** a space's Operator store */
  graph: (space: string) => Pick<Graph, 'get'>
  page: (
    at: {
      title: string
      lead: string
      status?: number
      layout?: string
      headers: Record<string, string>
    },
    said?: ReturnType<typeof markdown>,
  ) => Response
  nothingHere: () => Response
}

// A text's page is kept by no cache, gives no referrer and is not indexed.
let READ = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex',
}

/** `GET` a `wholePath`: the page reading a cut text's words whole, or, once
 * WHOLE_DAYS have passed since it was sent, the page saying its link has
 * expired and whom to ask. `clock` is the time, the runtime's by default. */
export let wholeDoor = async (
  host: WholeHost,
  req: Request,
  at: { space: string; eid: string },
  clock: Clock = system,
): Promise<Response> => {
  if (req.method != 'GET' && req.method != 'HEAD') return host.nothingHere()
  let space = await host.space(at.space)
  if (!space || space.trashed) return host.nothingHere()
  let whole = await wholeOf(host.graph(space.eid), at.eid)
  if (!whole) return host.nothingHere()
  let { words, sent } = whole
  let from = space.title || space.slug
  if (wholeExpired(sent, clock.now())) {
    return host.page(
      {
        title: 'This link has expired.',
        lead:
          `This link stayed open for ${WHOLE_DAYS} days after its text was sent. Ask ${from} to send it again.`,
        status: 410,
        headers: READ,
      },
    )
  }
  return host.page(
    {
      title: `From ${space.operator}`,
      lead: `The whole of a text from ${from}.`,
      layout: 'Data',
      headers: READ,
    },
    markdown(words),
  )
}
