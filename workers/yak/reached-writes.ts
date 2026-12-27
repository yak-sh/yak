// A person's writes about how they are told things
// (@yaks/operator/reached-writes), over this Worker's phone proofs and rows.
import { reachedApplyOf } from '@yaks/operator/reached-writes'
import type { Env } from './env.ts'
import { provePhone } from './phone-contact.ts'
import { personRows } from './side.ts'

export let reachedApply = reachedApplyOf<Env>({ provePhone, personRows })
