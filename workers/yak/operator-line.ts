// People's own numbers (@yaks/connections/own-numbers), their door, and the
// Operator's texts from them (@yaks/operator/operator-line), over this Worker's
// directory, phones and budget.
import { lineDoor as door } from '@yaks/connections/own-number-door'
import { ownNumbers } from '@yaks/connections/own-numbers'
import { operatorLines } from '@yaks/operator/operator-line'
import type { Own } from '@yaks/phone'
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
  relisted,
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
      reply: async (...came) =>
        (await import('./operator-texts.ts')).lineArrived(...came),
    },
    req,
    env,
    via,
    own,
  )
