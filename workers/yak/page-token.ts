// Who a page token names (@yaks/serving/page-token), by this Worker's sessions.
import { pagedBy } from '@yaks/serving/page-token'
import { held } from './browser-sessions.ts'
import type { Env } from './env.ts'

export let paged = pagedBy<Env>(held)
