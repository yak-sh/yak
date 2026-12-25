import { apex, mailFrom } from '@yaks/platform/host'
import {
  customFrom as outside,
  keyId,
  senderKeys,
} from '@yaks/mail/mail-senders'
import type { Directory } from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { vaulted, vaultOf } from '@yaks/connections/vault'

/** The attached domain `address` is at, when it is not the deployment's. */
export let customFrom = (
  env: Partial<Env>,
  address: string,
): string | undefined => outside(apex(env), address)

/** Whether the Worker already holds this domain's scoped sending key. */
export let hasMailSender = async (env: Partial<Env>, domain: string) =>
  vaulted(env) && await senderKeys(vaultOf(env)).has(domain)

/** Record the box's verified-domain result and keep its scoped key in the
 * vault. A temporarily unverified domain can use the same key once verified. */
export let setMailSender = async (
  env: Partial<Env>,
  domain: string,
  verified: boolean,
  token?: string,
) => {
  if (!token && !vaulted(env)) return
  await senderKeys(vaultOf(env)).keep(domain, verified, token)
}

export let dropMailSender = (env: Partial<Env>, domain: string) => {
  let vault = vaultOf(env), eid = keyId(domain)
  return vault.lock(eid, async () => await vault.drop(eid))
}

export let mailSenderToken = (env: Partial<Env>, domain: string) =>
  vaulted(env) ? senderKeys(vaultOf(env)).token(domain) : undefined

let selected = async (
  env: Partial<Env>,
  domains: string[],
) => {
  for (let domain of domains) {
    if (await mailSenderToken(env, domain)) return domain
  }
}

export let appAddress = async (
  env: Partial<Env>,
  dir: Pick<Directory, 'sendingMail'>,
  space: string,
  app: string,
) => {
  if (!vaulted(env)) return
  let { slug, domains } = await dir.sendingMail(space, app)
  let domain = slug && await selected(env, domains)
  if (domain) return `${slug}@${domain}`
}

/** The space mailbox used by its Operator. Keep the local part outside app
 * routing when an app has the same slug as its space. */
export let operatorAddress = async (
  env: Partial<Env>,
  dir: Pick<Directory, 'sendingMail' | 'answeringApp'>,
  space: Space,
) => {
  let domain = vaulted(env) && await selected(
    env,
    (await dir.sendingMail(space.eid)).domains,
  )
  if (!domain) return mailFrom(space.slug, null, env)
  let collision = await dir.answeringApp(space, space.slug)
  return `${collision ? space.slug + '+operator' : space.slug}@${domain}`
}

/** The provider a letter from an attached domain leaves through: the one its
 * hostname's mail domain names (`mail_domain{via}`), at the hostname itself or
 * its `mail.` domain; none when no hostname holds mail at `domain`. */
export let mailVia = async (
  dir: Pick<Directory, 'serves'>,
  domain: string,
): Promise<string | undefined> => {
  let aimed = await dir.serves(domain) ??
    (domain.startsWith('mail.') ? await dir.serves(domain.slice(5)) : null)
  let mail = aimed?.host.mail
  return mail?.name == domain ? mail.via : undefined
}

/** Whether a letter can leave from `address` at an attached domain now: its
 * mail domain's provider is the deploy's own, or Resend holding the domain's
 * verified scoped key. */
export let sendsFrom = async (
  env: Partial<Env>,
  dir: Pick<Directory, 'serves'>,
  address: string,
): Promise<boolean> => {
  let domain = customFrom(env, address)
  let via = domain && await mailVia(dir, domain)
  if (!domain || !via) return false
  return via != 'resend' || !!await mailSenderToken(env, domain)
}
