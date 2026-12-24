// The whole of a text of the Operator's that went cut to fit, at the short
// link it ends with (@yaks/phone `fitted`). The link names the row holding the
// words by its unguessable id, so whoever got the text reads the rest of it
// without signing in, until WHOLE_DAYS after the text was sent
// (@yaks/operator/operator-sent `wholeExpired`). Then the same address says the
// link has expired, and whom to ask.
import { type Clock, system } from '@yaks/fp'
import type { Comp, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { markdown } from '@yaks/ui/prose'
import { apex } from '@yaks/platform/host'
import { WHOLE_DAYS, wholeExpired } from '@yaks/operator/operator-sent'
import { wholePath } from '@yaks/platform/routes'
import { builderOf, SPACE } from './build-door.ts'
import { directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { home, nothingHere, page } from './pages.ts'

/** What ends a cut text: where the words of row `eid` in `space`'s Operator
 * store are read whole, for as long as the link is open. */
export let wholeLine = (env: Env, space: { slug: string }, eid: string) =>
  `All of it: https://${apex(env)}${wholePath(space.slug, eid)}`

/** The row keeping the text an Operator's answer `answer` went as. */
export let answerTextEid = (answer: string) =>
  derivedEid(`operator-answer-text|${answer}`)

/** A text that left an Operator's store: its words, and when it left (ISO). */
export type Whole = { words: string; sent: string }

/** The whole of a text that left an Operator's store: the row's, once it has a
 * time it was sent or handed to a sender. Null for any other row, a text that
 * arrived among them, or one not sent yet. */
export let wholeOf = async (g: Graph, eid: string): Promise<Whole | null> => {
  let [row] = await g.get([eid])
  let sent = (row?.delivered as Comp | undefined)?.at ??
    (row?.deliver as Comp | undefined)?.tried
  return row?.text && typeof sent == 'string'
    ? { words: String((row.doc as Comp | undefined)?.body ?? ''), sent }
    : null
}

/** What a space's Builder answers `wholeDoor`, which asks as the kernel.
 * `words` is for a kernel rolled back to code that reads it (README, Store and
 * Builder releases). */
export let wholeAsked = async (g: Graph, req: Request) => {
  let { eid } = await req.json() as { eid: string }
  let whole = await wholeOf(g, eid)
  return Response.json({ whole, words: whole?.words ?? null })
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
  req: Request,
  env: Env,
  at: { space: string; eid: string },
  clock: Clock = system,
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
  // An answer names `whole`, null for no text. A Builder on the code from
  // before `whole`, still running until it updates (README, Store and Builder
  // releases), answers `words` alone, with no time the text was sent, so its
  // link does not expire. An answer naming neither is a fault to report, not a
  // text that is not there.
  let got = await answer.json() as {
    whole?: Whole | null
    words?: string | null
  }
  if (!('whole' in got) && !('words' in got)) {
    throw new Error('whole text: the Builder answered neither whole nor words')
  }
  let words = 'whole' in got ? got.whole?.words : got.words
  if (words == null) return nothingHere(env)
  let sent = got.whole?.sent
  let from = space.title || space.slug
  if (sent && wholeExpired(sent, clock.now())) {
    return page(
      env,
      {
        title: 'This link has expired.',
        lead:
          `This link stayed open for ${WHOLE_DAYS} days after its text was sent. Ask ${from} to send it again.`,
        status: 410,
        headers: READ,
      },
      home(env),
    )
  }
  return page(
    env,
    {
      title: `From ${space.operator}`,
      lead: `The whole of a text from ${from}.`,
      layout: 'Data',
      headers: READ,
    },
    markdown(words),
  )
}
