// The mail domains a space's own addresses live at: set up, read and removed
// through the providers config.ts `mailDomains` lends, each under its name
// (lent.ts), its key read from the Worker's environment at its use. Nothing
// here holds a provider's id for a domain: a domain is its name, and a
// hostname row names the provider that carries it (`mail_domain{via}`).
import type { MailDomains } from '@yaks/host/senders'
import type { Env } from './env.ts'
import { mailDomains as config } from './config.ts'
import { sharing } from './lib/shared.ts'

// One lending per environment. Its options read the environment as they are
// used, so a key put after the first call is used by the next.
let held = new WeakMap<object, Record<string, MailDomains>>()

let lending = (env: object) =>
  sharing(
    held,
    env,
    () => import('./lent.ts').then((m) => m.lent(env, 'mailDomains', config)),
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
  let all = await lending(env)
  if (!Object.hasOwn(all, via)) {
    throw new Error(`no mail domains ${via} are lent`)
  }
  return all[via]
}

/** The provider a new mail domain is set up with. */
export let MAIL_VIA = config.via
