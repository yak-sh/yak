// People's own numbers (@yaks/connections/own-numbers), their door, and the
// Operator's texts from them (@yaks/operator/operator-line), over this Worker's
// directory, phones and budget.
import { lineDoor as door } from '@yaks/connections/own-number-door'
import { ownNumbers } from '@yaks/connections/own-numbers'
import { operatorLines } from '@yaks/operator/operator-line'
import type { Own } from '@yaks/phone'
import type { Space } from '@yaks/platform/directory-types'
import { ctxOf, ownConnection } from './connections.ts'
import { directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { countedTexts } from './meter.ts'
import { ledger } from './model-spend.ts'
import { ownPhones as owned, phoneAt, phoneOf } from './phones.ts'
import { meta } from './speaks.ts'
import type { Ctx } from './tool.ts'

let directory = (env: Env) => directoryOf(env.STORE)

let numbers = ownNumbers<Env>({
  ctxOf,
  ownConnection,
  meta: (env) => meta(env),
  directory,
  owned: (env) => owned(env),
})

export let {
  numbersOf,
  campaignOf,
  repliesOf,
  lined,
  pointed,
  unlining,
  accountFor,
} = numbers

export let { phoneSend, phoneNumbers, outboundPhone, lineFor, answerText } =
  operatorLines<Env, Ctx>({
    numbers,
    ownConnection,
    owned: (env) => owned(env),
    phoneAt: (env, chosen) => phoneAt(env, chosen),
    phoneOf: (env, chosen) => phoneOf(env, chosen),
    directory,
    ledger: (env) => ledger(env),
    counted: countedTexts,
  })

/** `GET /<via>/<ticket>`: a text that reached a person's connected number. */
export let lineDoor = (req: Request, env: Env, via: string, own: Own) =>
  door<Env>(
    {
      numbers,
      meta: (env) => meta(env),
      directory,
      app: async (env, at, arrival, sender) =>
        (await import('./app-texts.ts')).appArrived(env, at, arrival, sender),
      inbound: async (env, space, line, number) => {
        let { kernelOf } = await import('./build-door.ts')
        let response = await kernelOf(env, space.eid)('/operator/inbound', {
          line,
          number,
        })
        if (!response.ok) {
          throw new Error('Operator inbound lookup: ' + await response.text())
        }
        return (await response.json() as { inbound: boolean }).inbound
      },
      space: async (env, space, arrival, sender) =>
        (await import('./operator-signup.ts'))
          .spaceArrived(env, space, arrival, sender),
      reply: lineArrived,
    },
    req,
    env,
    via,
    own,
  )

/** A customer-line reply enters its scoped sender's conversation in the
 * space whose Operator texted them. The callback supplies an unverified
 * sender, never a platform person found by the claimed phone. */
export let lineArrived = async (
  env: Env,
  spaces: Space[],
  arrival: import('@yaks/phone').Arrival & { via: string },
  person: string,
) => {
  let { requestId } = await import('@yaks/operator/operator-letters')
  let { kernelOf } = await import('./build-door.ts')
  let texted = { from: arrival.from, to: arrival.to }
  let asked = (space: Space, path: string, body: unknown, person = '') =>
    kernelOf(env, space.eid)(
      path,
      body,
      person ? { 'x-yak-person': person } : {},
    )
  for (let space of spaces.filter((s) => !s.trashed)) {
    let found = await asked(space, '/operator/letter', { texted })
    await found.body?.cancel()
    if (found.status == 404) continue
    if (!found.ok) throw new Error(`Operator text lookup: ${found.status}`)
    let { controlText, controlReply } = await import('./operator-signup.ts')
    let { keyword } = await import('@yaks/phone')
    let { stopped } = await controlText(env, space, arrival, person)
    let word = keyword(arrival.text, false)
    if (word) {
      await controlReply(env, space, arrival, word)
      return { space, fresh: false }
    }
    if (stopped) return { space, fresh: false }
    let { pictures } = await import('./operator-texts.ts')
    let { files, say } = await pictures(env, space, arrival)
    let response = await asked(space, '/operator/replied', {
      say,
      request: {
        channel: 'texted',
        address: arrival.from,
        reply_to: arrival.to,
        via: arrival.via,
        files,
      },
      options: {
        id: requestId(space.eid, `${arrival.via}:${arrival.id}`),
      },
      texted,
    }, person)
    if (!response.ok) {
      throw new Error('Operator text intake failed: ' + await response.text())
    }
    await response.body?.cancel()
    return { space, fresh: response.status == 202 }
  }
  return null
}
