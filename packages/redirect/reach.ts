// What the certificates are checked through: public DNS, and the load balancer
// asked for a name before that name's DNS points at it.
import type { CertificatePorts } from './certificates.ts'

let plain = (name: string): string => name.toLowerCase().replace(/[.]$/, '')

/** Whether public DNS answers a record. */
export let answered =
  (send: typeof fetch = fetch): CertificatePorts['points'] =>
  async ({ type, name, content }) => {
    let r = await send(
      `https://dns.google/resolve?name=${
        encodeURIComponent(name)
      }&type=${type}`,
      { signal: AbortSignal.timeout(10_000) },
    )
    if (!r.ok) {
      await r.body?.cancel()
      throw new Error(`redirect: DNS answered ${r.status}`)
    }
    let { Answer = [] } = await r.json() as {
      Answer?: { name: string; data: string }[]
    }
    return Answer.some((a) =>
      plain(a.name) == plain(name) && plain(a.data) == plain(content)
    )
  }

/** Whether the host at `address` holds a trusted certificate for a name. */
export let handshakes =
  (address: string): CertificatePorts['serves'] => async (name) => {
    let tcp = await Deno.connect({ hostname: address, port: 443 })
    let tls: Deno.TlsConn | undefined
    let shut = () => {
      try {
        ;(tls ?? tcp).close()
      } catch { /* closed already */ }
    }
    let late = setTimeout(shut, 10_000)
    try {
      tls = await Deno.startTls(tcp, { hostname: name })
      await tls.handshake()
      return true
    } catch {
      return false
    } finally {
      clearTimeout(late)
      shut()
    }
  }
