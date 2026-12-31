// The mail domains of this Worker's spaces: @yaks/mail/domains over the
// providers config.ts `mailDomains` names, DNS and the directory. A subdomain's
// records are written in the zone CF_ZONE with a token that edits DNS there
// and nothing else.
import { subdomains as zoneOf } from '@yaks/cloudflare/subdomains'
import { doh } from '@yaks/domains/doh'
import { lent } from '@yaks/host/lending'
import type { MailDomains } from '@yaks/host/senders'
import {
  type Attached,
  attached,
  type Subdomains,
  subdomains,
} from '@yaks/mail/domains'
import type { Space } from '@yaks/platform/directory-types'
import { apex, type Host } from '@yaks/platform/host'
import { paid } from '@yaks/platform/plans'
import { caught, observer } from '@yaks/workerd/defects'
import { sharing } from '@yaks/workerd/shared'
import { mailDomains as config } from './config.ts'
import { type Directory, directoryOf, stamp } from './directory.ts'
import type { Env } from './env.ts'

let providers = lent(
  'mailDomains',
  config,
  async (env, kind, from) => (await import('./lent.ts')).lent(env, kind, from),
  sharing,
)

/** The mail domains lent as `via`: config.ts `mailDomains`'s own by default.
 * Resend's run on the box where the deploy leaves them to it. */
export let mailDomains = async (
  env: object,
  via: string = config.via,
): Promise<MailDomains> => {
  let { RESEND_BOX, RESEND_BOX_BRIDGE_SECRET, BLOBS } = env as Partial<Env>
  let boxed = RESEND_BOX == 'on' || !!RESEND_BOX_BRIDGE_SECRET
  if (via != 'resend' || !boxed || !BLOBS) return await providers(env, via)
  return (await import('@yaks/resend/box-queue')).queue(BLOBS).domains
}

let ports = (env: object) => ({
  provider: (via: string) => mailDomains(env, via),
  via: config.via,
  caught,
})

/** The mail of domains people attach. */
export let domainMail = (env: Partial<Env>): Attached =>
  attached({
    ...ports(env),
    resolve: (name, type) =>
      doh(globalThis.fetch, env.DNS_API, {
        observe: observer(),
        clock: env.CLOCK,
      })(name, type),
  })

/** The mail of spaces' subdomains, which the Plus plan has: a free space keeps
 * `<space>@yaks.app` alone. */
export let spaceMail = (
  env: Partial<Env> & Host,
  dir?: Pick<Directory, 'space'>,
): Subdomains<Space> =>
  subdomains<Space>({
    ...ports(env),
    domain: apex(env),
    dns: zoneOf(() => ({
      zone: env.CF_ZONE,
      token: env.CF_DNS_TOKEN,
      api: env.HOSTNAMES_API,
    })),
    entitled: (space) => !!env.STORE && !space.trashed && paid(space.tier),
    holder: (slug) => (dir ?? directoryOf(env.STORE!)).space(slug),
    save: (space, mail) =>
      stamp({ ...env, STORE: env.STORE! }, {
        entities: [{ entity: { eid: space.eid }, mail_domain: mail }],
      }),
  })
