import { secretEid, type Vault } from '@yaks/secrets'
import { parts } from '@yaks/mail'

type Key = { token: string; verified: boolean }

let nameOf = (domain: string) => `resend-mail-sender:${domain}`
export let keyId = (domain: string): string => secretEid(nameOf(domain))

export type SenderKeys = {
  has: (domain: string) => Promise<boolean>
  token: (domain: string) => Promise<string | undefined>
  keep: (domain: string, verified: boolean, token?: string) => Promise<void>
  drop: (domain: string) => Promise<void>
}

export let senderKeys = (vault: Vault): SenderKeys => {
  let read = async (domain: string): Promise<Key | undefined> => {
    let row = await vault.read(keyId(domain))
    return row?.value ? JSON.parse(row.value) as Key : undefined
  }
  return {
    has: async (domain: string) => !!await read(domain),
    token: async (domain: string) => {
      let key = await read(domain)
      return key?.verified ? key.token : undefined
    },
    keep: (domain: string, verified: boolean, token?: string) => {
      let eid = keyId(domain)
      return vault.lock(eid, async () => {
        let old = await read(domain)
        let key = token ?? old?.token
        if (key && (key != old?.token || verified != old?.verified)) {
          await vault.seal(eid, {
            handle: eid,
            name: nameOf(domain),
            value: JSON.stringify({ token: key, verified }),
          })
        }
      })
    },
    drop: (domain: string) => {
      let eid = keyId(domain)
      return vault.lock(eid, async () => await vault.drop(eid))
    },
  }
}

/** The domain `address` is at, when it is not the deployment's own `apex`. */
export let customFrom = (apex: string, address: string): string | undefined => {
  let domain = parts(address)?.[1]?.toLowerCase()
  return domain && domain != apex ? domain : undefined
}
