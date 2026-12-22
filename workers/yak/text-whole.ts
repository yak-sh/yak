// The whole of a text of the Operator's that went cut to fit, at the short
// link it ends with (@yaks/phone `fitted`). The link names the row holding the
// words by its unguessable id, so whoever got the text reads the rest of it
// without signing in.
import type { Comp, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { markdown } from '@yaks/ui/prose'
import { apex } from '@yaks/platform/host'
import { wholePath } from '@yaks/platform/routes'
import { builderOf, SPACE } from './build-door.ts'
import { directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { nothingHere, page } from './pages.ts'

/** What ends a cut text: where the words of row `eid` in `space`'s Operator
 * store are read whole. */
export let wholeLine = (env: Env, space: { slug: string }, eid: string) =>
  `All of it: https://${apex(env)}${wholePath(space.slug, eid)}`

/** The row keeping the text an Operator's answer `answer` went as. */
export let answerTextEid = (answer: string) =>
  derivedEid(`operator-answer-text|${answer}`)

/** The words of a text that left an Operator's store: the row's, once it was
 * sent or handed to a sender; null for any other row, a text that arrived
 * among them. */
export let wholeOf = async (g: Graph, eid: string): Promise<string | null> => {
  let [row] = await g.get([eid])
  let left = row?.delivered || (row?.deliver as Comp | undefined)?.tried
  return row?.text && left
    ? String((row.doc as Comp | undefined)?.body ?? '')
    : null
}

/** What a space's Builder answers `wholeDoor`, which asks as the kernel. */
export let wholeAsked = async (g: Graph, req: Request) => {
  let { eid } = await req.json() as { eid: string }
  return Response.json({ words: await wholeOf(g, eid) })
}

/** `GET` a `wholePath`: the page reading a cut text's words whole. */
export let wholeDoor = async (
  req: Request,
  env: Env,
  at: { space: string; eid: string },
) => {
  if (req.method != 'GET' && req.method != 'HEAD') return nothingHere(env)
  let space = await directoryOf(env.STORE).answering(at.space)
  if (!space || space.trashed) return nothingHere(env)
  let answer = await builderOf(env, space.eid)(() =>
    new Request('https://builder/operator/whole', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-yak-kernel': '1',
        [SPACE]: space.eid,
      },
      body: JSON.stringify({ eid: at.eid }),
    })
  )
  if (!answer.ok) throw new Error(`whole text: ${await answer.text()}`)
  let { words } = await answer.json() as { words: string | null }
  if (words == null) return nothingHere(env)
  return page(
    env,
    {
      title: `From ${space.operator}`,
      lead: `The whole of a text from ${space.title || space.slug}.`,
      layout: 'Data',
      headers: {
        'cache-control': 'private, no-store',
        'referrer-policy': 'no-referrer',
        'x-robots-tag': 'noindex',
      },
    },
    markdown(words),
  )
}
