// The directory's domains, kept by this Worker, which holds their keys.
import { domainWork as work } from '@yaks/directory/domain-work'
import type { Domains } from '@yaks/directory/domains-effects'
import { domainsAt } from './domains.ts'
import type { Env } from './env.ts'

export let domainWork = (env: Env): Domains => work(domainsAt(env))
