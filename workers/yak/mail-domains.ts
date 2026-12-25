// The mail domains of this platform's spaces (@yaks/mail/domains), wired to its
// providers, its DNS and its directory: the providers config.ts `mailDomains`
// lends, each under its name (lent.ts), its key read from the Worker's
// environment at its use; and the yaks.app zone (CF_ZONE), written with the
// platform's own token (CF_DNS_TOKEN: Zone → DNS → Edit there and nothing
// else).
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

let lending = lent(
  'mailDomains',
  config,
  async (env, kind, from) => (await import('./lent.ts')).lent(env, kind, from),
  sharing,
)

/** The mail domains lent as `via`: config.ts `mailDomains`'s own by
 * default, which is the provider a new mail domain is set up with. Resend's
 * run on the box where the deploy leaves them to it. */
export let mailDomains = async (
  env: object,
  via: string = config.via,
): Promise<MailDomains> => {
  let box = env as Partial<Env>
  if (via === 'resend' && box.RESEND_BOX_BRIDGE_SECRET && box.BLOBS) {
    return (await import('./resend-box.ts')).boxMail(box as Env).domains
  }
  return await lending(env, via)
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
