// Proving a person's number (@yaks/identity/phone-contact), over this Worker's
// directory, phone and budget.
import { charged } from '@yaks/billing/text-spend'
import {
  consentPhone as consent,
  type ProofHost,
  provePhone as prove,
} from '@yaks/identity/phone-contact'
import { REPLIES } from '@yaks/operator/operator-text-words'
import type { Space } from '@yaks/platform/directory-types'
import { directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { ledger } from './model-spend.ts'
import { phoneOf } from './phones.ts'
import { meta } from './speaks.ts'

let host = (env: Env): ProofHost => ({
  directory: directoryOf(env.STORE),
  meta: meta(env),
  secret: env.SESSION_SECRET,
  welcome: REPLIES.welcome,
  send: async (space, person, to, text) =>
    charged(ledger(env), space, await phoneOf(env), person).send({ to, text }),
})

export let provePhone = (
  env: Env,
  person: string,
  space: Space,
  number: string,
  agreed: boolean,
  code?: string,
  source?: string,
) => prove(host(env), person, space, number, agreed, code, source)

export let consentPhone = (
  env: Env,
  person: string,
  space: Space,
  number: string,
  source?: string,
) => consent(host(env), person, space, number, source)
