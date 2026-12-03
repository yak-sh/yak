import { mailFrom } from '@yaks/platform/host'
import { keyId, senderKeys } from '@yaks/platform/mail-senders'
import type { Directory, Space } from './directory.ts'
import type { Env } from './env.ts'
import { vaulted, vaultOf } from './vault.ts'

export { customFrom } from '@yaks/platform/mail-senders'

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
