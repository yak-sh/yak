import { Decrypter, Encrypter } from 'age-encryption'

export type Source = {
  id: string
  compatibility: string
  entries: AsyncIterable<
    { name: string; body: ReadableStream<Uint8Array>; count?: number }
  >
}
export type Destination = {
  put(name: string, body: Uint8Array, expiresAt: string): Promise<string>
  get(name: string, version: string): Promise<Uint8Array>
}
export type Part = {
  name: string
  version: string
  digest: string
  bytes: number
}
export type Inventory = {
  format: 1
  source: string
  compatibility: string
  createdAt: string
  expiresAt: string
  entries: { name: string; count: number; parts: Part[] }[]
}
export type Root = {
  name: string
  version: string
  digest: string
  pages: Part[]
}
export type Anchor = {
  record(root: Root): Promise<void>
  read(): Promise<Root | undefined>
}
let limit = 4 * 1024 * 1024
let digest = async (bytes: Uint8Array): Promise<string> =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)),
    ),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('')
let opaque = (): string =>
  Array.from(
    crypto.getRandomValues(new Uint8Array(24)),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('')
let seal = async (
  bytes: Uint8Array,
  recipients: readonly string[],
): Promise<Uint8Array> => {
  let e = new Encrypter()
  for (let recipient of recipients) e.addRecipient(recipient)
  return await e.encrypt(bytes)
}
let open = async (bytes: Uint8Array, identity: string): Promise<Uint8Array> => {
  let d = new Decrypter()
  d.addIdentity(identity)
  return await d.decrypt(bytes)
}
let readPart = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<Uint8Array | undefined> => {
  let chunks: Uint8Array[] = [], size = 0
  while (size < limit) {
    let { value, done } = await reader.read()
    if (done) break
    if (!value) continue
    if (value.length > limit - size) {
      throw new Error('source chunk exceeds bounded part size')
    }
    chunks.push(value)
    size += value.length
  }
  if (!size) return undefined
  let out = new Uint8Array(size), at = 0
  for (let chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}

/** Write bounded encrypted parts, inventory pages and an independently anchored root last. */
export let backup = async (
  source: Source,
  destination: Destination,
  anchor: Anchor,
  recipients: readonly string[],
  options: { now?: Date; expiresAt: string },
): Promise<Root> => {
  if (!recipients.length) {
    throw new Error('backup needs at least one age recipient')
  }
  let createdAt = (options.now ?? new Date()).toISOString()
  let entries: Inventory['entries'] = []
  for await (let entry of source.entries) {
    let reader = entry.body.getReader(), parts: Part[] = [], count = 0
    try {
      while (true) {
        let plain = await readPart(reader)
        if (!plain) break
        let ciphertext = await seal(plain, recipients), name = opaque()
        let version = await destination.put(name, ciphertext, options.expiresAt)
        parts.push({
          name,
          version,
          digest: await digest(plain),
          bytes: plain.length,
        })
        count += plain.length
      }
    } finally {
      reader.releaseLock()
    }
    entries.push({ name: entry.name, count: entry.count ?? count, parts })
  }
  let inventory: Inventory = {
    format: 1,
    source: source.id,
    compatibility: source.compatibility,
    createdAt,
    expiresAt: options.expiresAt,
    entries,
  }
  let text = new TextEncoder().encode(JSON.stringify(inventory)),
    pages: Part[] = []
  for (let at = 0; at < text.length; at += limit) {
    let plain = text.slice(at, at + limit),
      ciphertext = await seal(plain, recipients),
      name = opaque()
    let version = await destination.put(name, ciphertext, options.expiresAt)
    pages.push({
      name,
      version,
      digest: await digest(plain),
      bytes: plain.length,
    })
  }
  let ciphertext = await seal(
    new TextEncoder().encode(JSON.stringify({ pages })),
    recipients,
  )
  let name = opaque(),
    version = await destination.put(name, ciphertext, options.expiresAt)
  let root = { name, version, digest: await digest(ciphertext), pages }
  await anchor.record(root)
  return root
}

/** Check anchor, exact versions, order, hashes, counts and source before yielding restored entries. */
export let restore = async function* (
  root: Root,
  expectedSource: string,
  destination: Destination,
  anchor: Anchor,
  identity: string,
): AsyncGenerator<
  { name: string; body: Uint8Array; count: number; inventory: Inventory }
> {
  let pinned = await anchor.read()
  if (!pinned || JSON.stringify(pinned) != JSON.stringify(root)) {
    throw new Error('backup root does not match independent anchor')
  }
  let rootCipher = await destination.get(root.name, root.version)
  if (await digest(rootCipher) != root.digest) {
    throw new Error('root digest mismatch')
  }
  let rootData = JSON.parse(
    new TextDecoder().decode(await open(rootCipher, identity)),
  ) as { pages: Part[] }
  if (JSON.stringify(rootData.pages) != JSON.stringify(root.pages)) {
    throw new Error('root page order mismatch')
  }
  let raw = new Uint8Array(root.pages.reduce((n, page) => n + page.bytes, 0)),
    offset = 0
  for (let page of root.pages) {
    let bytes = await open(
      await destination.get(page.name, page.version),
      identity,
    )
    if (bytes.length != page.bytes || await digest(bytes) != page.digest) {
      throw new Error('inventory page missing or corrupt')
    }
    raw.set(bytes, offset)
    offset += bytes.length
  }
  let inventory = JSON.parse(new TextDecoder().decode(raw)) as Inventory
  if (inventory.format != 1 || inventory.source != expectedSource) {
    throw new Error('backup source or format mismatch')
  }
  for (let entry of inventory.entries) {
    let chunks: Uint8Array[] = [], total = 0
    for (let part of entry.parts) {
      let bytes = await open(
        await destination.get(part.name, part.version),
        identity,
      )
      if (
        bytes.length != part.bytes || await digest(bytes) != part.digest ||
        bytes.length > limit
      ) throw new Error('backup part missing or corrupt')
      chunks.push(bytes)
      total += bytes.length
    }
    if (total != entry.count) throw new Error('backup entry count mismatch')
    let body = new Uint8Array(total), at = 0
    for (let chunk of chunks) {
      body.set(chunk, at)
      at += chunk.length
    }
    yield { name: entry.name, body, count: entry.count, inventory }
  }
}
