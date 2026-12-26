// An app's `./api/line` door: the number it texts from, and what it sent.
import type { NumbersEnv, OwnNumbers } from '@yaks/connections/own-numbers'
import { Unsent } from '@yaks/host/senders'
import { writes } from '@yaks/member'
import { appReads } from '@yaks/member/app-authority'
import { Denied } from '@yaks/phone'
import type { Answer } from './api-answers.ts'

let DAY = 86_400_000

/**
 * `GET ./api/line`: the number the app texts from, as the directory gives
 * it, and the 10DLC campaign recorded beside it (@yaks/connections/own-numbers
 * `campaignOf`); null for either it has none of. Anyone who reads the app
 * may ask.
 *
 * `GET ./api/line?sent`: `{number, sent}`, every text the account holding that
 * number sent in the last 24 hours, each `{id, at}` as its provider lists it,
 * whichever program sent it; `sent` is null where no connected account holds
 * the number. Only someone who writes in the app may ask: it calls the
 * provider with the owner's key, and may take it ten seconds.
 */
export let lineAnswering = <E extends NumbersEnv>(
  lines: () => Promise<
    Pick<OwnNumbers<E>, 'accountFor' | 'campaignOf'>
  >,
): Answer<E> =>
async ({ req, env, path, space, app, who, refuse, json }) => {
  if (path != '/line') return null
  if (req.method != 'GET') return json(405, 'method_not_allowed')
  if (!appReads(app.access, who)) return await refuse('not_a_reader')
  let number = app.phone || null
  let { accountFor, campaignOf } = await lines()
  if (new URL(req.url).searchParams.has('sent')) {
    if (!writes(who.role)) return await refuse()
    let account = number ? await accountFor(env, number, space) : null
    let since = (env.CLOCK?.now() ?? Date.now()) - DAY
    try {
      return Response.json({
        number,
        sent: await account?.sent(new Date(since).toISOString()) ?? null,
      })
    } catch (error) {
      // A slow provider, or a key it refuses, is no fault of ours.
      if (!(error instanceof Unsent || error instanceof Denied)) throw error
      return json(503, 'line_unavailable', error.message)
    }
  }
  return Response.json({
    number,
    campaign: number ? await campaignOf(env, number) : null,
  })
}
