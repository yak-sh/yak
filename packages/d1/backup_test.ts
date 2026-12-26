// A throwaway vault, sealed for two spaces, is backed up as its rows and its
// yak export; a fresh vault rebuilt from those two entries alone reads both
// spaces' values back. A missing VAULT_KEY, or no export, is refused.

import { assertEquals, assertRejects } from '@std/assert'
import { generateIdentity, identityToRecipient } from 'age-encryption'
import { toBase64 } from '@yaks/fp'
import { opened, packed } from '@yaks/secrets/export'
import { test } from '@yaks/testing'
import { vaultEntries, type YakExport } from './backup.ts'
import { d1 } from './testing.ts'
import { d1Vault, keptVaultRows, vaultKey } from './vault.ts'

let rawKey = async (): Promise<string> =>
  toBase64(
    new Uint8Array(
      await crypto.subtle.exportKey(
        'raw',
        await crypto.subtle.generateKey(
          { name: 'AES-GCM', length: 256 },
          true,
          [
            'encrypt',
            'decrypt',
          ],
        ),
      ),
    ),
  )

let text = (stream: ReadableStream<Uint8Array>) => new Response(stream).text()

test('rows and the yak export rebuild a vault from nothing else', async () => {
  let identity = await generateIdentity()
  let recipient = await identityToRecipient(identity)
  let keyText = await rawKey()
  let vault = d1Vault(d1(), vaultKey(keyText))
  let spaceA = crypto.randomUUID()
  let spaceB = crypto.randomUUID()
  await vault.seal(spaceA, { handle: 'a', value: 'alpha' })
  await vault.seal(spaceB, { handle: 'b', value: 'beta' })

  let [rowsEntry, yakEntry] = vaultEntries({
    vault,
    yakExport: async () => ({
      text: await packed(
        {
          salt: toBase64(await vault.salt()),
          secrets: [],
          worker: { VAULT_KEY: keyText },
        },
        [recipient],
      ),
      keys: ['VAULT_KEY'],
    }),
  })
  let rows = JSON.parse(await text(await rowsEntry.open())).rows as [
    string,
    string,
  ][]
  let whole = await opened(await text(await yakEntry.open()), identity)

  // Nothing in the rows is readable without the key: they are the sealed bytes.
  assertEquals(rows.some(([, v]) => v.includes('alpha')), false)

  let rebuilt = d1Vault(d1(), vaultKey(whole.worker!.VAULT_KEY))
  await rebuilt.restoreRows(rows)
  assertEquals(toBase64(await rebuilt.salt()), whole.salt)
  assertEquals((await rebuilt.read(spaceA))?.value, 'alpha')
  assertEquals((await rebuilt.read(spaceB))?.value, 'beta')
})

test('the yak entry refuses an export without VAULT_KEY, or none', async () => {
  let identity = await generateIdentity()
  let recipient = await identityToRecipient(identity)
  let vault = d1Vault(d1(), vaultKey(await rawKey()))
  let entry = (yakExport: () => Promise<YakExport | null>) =>
    vaultEntries({ vault, yakExport })[1]

  await assertRejects(() => entry(() => Promise.resolve(null)).open())
  await assertRejects(() =>
    entry(async () => ({
      text: await packed({ secrets: [], worker: {} }, [recipient]),
      keys: [],
    })).open()
  )
})

test('an exclusion matches the erased ciphertext, not a newer value under the same eid', async () => {
  let key = vaultKey(await rawKey()), eid = crypto.randomUUID()
  let source = d1Vault(d1(), key)
  await source.salt()
  await source.seal(eid, { handle: 'a', value: 'erased' })
  let old = await source.rows()
  await source.seal(eid, { handle: 'a', value: 'newer' })
  let [past] = await source.trash()
  let omit = (kind: string, id: string) =>
    kind == 'credential' && id == `${eid}/${past.digest}`
  let earlier = d1Vault(d1(), key), later = d1Vault(d1(), key)
  await earlier.restoreRows(keptVaultRows(old, omit))
  await later.restoreRows(keptVaultRows(await source.rows(), omit))
  assertEquals(await earlier.read(eid), undefined)
  assertEquals((await later.read(eid))?.value, 'newer')
  await assertRejects(() => later.restoreRows(old), Error, 'not empty')
})
