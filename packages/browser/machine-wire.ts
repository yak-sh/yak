export let MACHINE_BROWSER_PATH = '/api/managed-browser/machine'
export let MACHINE_BROWSER_PROTOCOL = 'yak-browser'
export let MACHINE_CAPACITY = 2
export let EXTENSION_DOWNLOAD = 20_000
export let EXTENSION_UNAVAILABLE = 4400
export let MAX_FRAME = 2 * 1024 * 1024

export type Packet =
  | { kind: 'open'; id: string; hosts: string[]; extension?: string }
  | { kind: 'close'; id: string; reason?: 'extension' }
  | { kind: 'data'; id: string; data: string }

export let browserHosts = (hosts: unknown): hosts is string[] =>
  Array.isArray(hosts) && hosts.length > 0 && hosts.length <= 32 &&
  hosts.every((host: unknown) =>
    typeof host == 'string' && host.length <= 253 &&
    /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)
  )

/** An extension build is a ZIP at an https address the machine fetches. */
export let extensionAddress = (value: unknown): value is string => {
  if (typeof value != 'string' || value.length > 2_048) return false
  try {
    let url = new URL(value)
    return url.protocol == 'https:' && !url.username && !url.password
  } catch {
    return false
  }
}

export let packet = (raw: unknown): Packet | undefined => {
  if (typeof raw != 'string' || raw.length > MAX_FRAME) return
  try {
    let message = JSON.parse(raw)
    if (!message || typeof message.id != 'string' || message.id.length != 36) {
      return
    }
    if (
      message.kind == 'open' && browserHosts(message.hosts) &&
      (message.extension == null || extensionAddress(message.extension))
    ) {
      let { id, hosts, extension } = message
      return { kind: 'open', id, hosts, ...extension ? { extension } : {} }
    }
    if (message.kind == 'close') {
      return {
        kind: 'close',
        id: message.id,
        ...message.reason == 'extension' ? { reason: 'extension' } : {},
      }
    }
    if (message.kind == 'data' && typeof message.data == 'string') {
      return { kind: 'data', id: message.id, data: message.data }
    }
  } catch {
    return
  }
}
