// The mail domains a space's own addresses live at: set up, read and removed
// through the providers config.ts `mailDomains` lends, each under its name
// (lent.ts), its key read from the Worker's environment at its use. Nothing
// here holds a provider's id for a domain: a domain is its name, and a
// hostname row names the provider that carries it (`mail_domain{via}`).
import { lent } from '@yaks/host/lending'
import type { MailDomains } from '@yaks/host/senders'
import type { Env } from './env.ts'
import { mailDomains as config } from './config.ts'
import { sharing } from '@yaks/workerd/shared'

let lending = lent(
  'mailDomains',
  config,
  async (env, kind, from) => (await import('./lent.ts')).lent(env, kind, from),
  sharing,
)

/** The mail domains lent as `via`: config.ts `mailDomains`'s own by
 * default, which is the provider a new mail domain is set up with. */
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

/** The provider a new mail domain is set up with. */
export let MAIL_VIA = config.via
