// Read and write bounded binary age objects by exact version and ciphertext digest.
import { Decrypter, Encrypter } from 'age-encryption'
import type { Destination, Root } from './types.ts'

export const PART_BYTES = 4 * 1024 * 1024
export const CIPHERTEXT_BYTES = 5 * 1024 * 1024
let hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
export let digest = async (bytes: Uint8Array): Promise<string> =>
  hex(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)),
    ),
  )
let opaque = () => hex(crypto.getRandomValues(new Uint8Array(24)))

let encoder = new TextEncoder()
export let encode = (value: unknown): Uint8Array =>
  encoder.encode(JSON.stringify(value))
export let decode = <T>(bytes: Uint8Array): T => {
  try {
    return JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(bytes),
    ) as T
  } catch {
    throw new Error('invalid backup inventory JSON')
  }
}

export type Write = (bytes: Uint8Array) => Promise<Root>
export type Read = (ref: Root) => Promise<Uint8Array>

export let same = (a: Root, b: Root): boolean =>
  a.name === b.name && a.version === b.version && a.digest === b.digest

export let sealer = (recipients: readonly string[]): Encrypter => {
  let age = new Encrypter()
  if (!recipients.length) {
    throw new Error('backup needs at least one age recipient')
  }
  for (let recipient of recipients) age.addRecipient(recipient)
  return age
}

export let writing = (
  age: Encrypter,
  destination: Pick<Destination, 'put'>,
  expiresAt: string,
): Write =>
async (bytes) => {
  if (bytes.length > PART_BYTES) {
    throw new Error('backup part exceeds plaintext limit')
  }
  let ciphertext = await age.encrypt(bytes)
  if (ciphertext.length > CIPHERTEXT_BYTES) {
    throw new Error('backup part exceeds ciphertext limit')
  }
  let name = opaque(), hash = await digest(ciphertext)
  let version = await destination.put(name, ciphertext, expiresAt)
  if (!version || version.length > 1024) {
    throw new Error('invalid backup version ID')
  }
  return { name, version, digest: hash }
}

export let reading = (
  identity: string,
  destination: Pick<Destination, 'get'>,
): Read => {
  let age = new Decrypter()
  try {
    age.addIdentity(identity)
  } catch {
    throw new Error('invalid age identity')
  }
  return async (ref) => {
    let ciphertext = await destination.get(ref.name, ref.version)
    if (
      ciphertext.length > CIPHERTEXT_BYTES ||
      await digest(ciphertext) !== ref.digest
    ) {
      throw new Error('backup ciphertext digest or size mismatch')
    }
    let bytes = await age.decrypt(ciphertext)
    if (bytes.length > PART_BYTES) {
      throw new Error('backup part exceeds plaintext limit')
    }
    return bytes
  }
}
