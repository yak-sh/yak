// Retiring an app's storage (@yaks/release/durable-retirement), over this
// Worker's directory and confirmation letters.
import { retirements } from '@yaks/release/durable-retirement'
import { requested } from './confirm.ts'
import type { Env } from './env.ts'
import { meta } from './speaks.ts'

export let { retirementRequested, retirementLetter, retiredStorage } =
  retirements<Env>({
    rows: (env) => meta(env),
    requested: (...asked) => requested(...asked),
  })
