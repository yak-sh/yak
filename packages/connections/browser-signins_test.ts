// A browser sign-in saved, forgotten or expired, and saved again, in the vault
// yaks.app keeps it in.
import { d1 } from '../d1/testing.ts'
import type { D1Like } from '@yaks/d1'
import { savedSignIns } from '@yaks/browser/saved-sign-in'
import { mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { type BrowserSignInHost, browserSignIns } from './browser-signins.ts'
import type { ConnectionEnv } from './connection-reads.ts'

let DAY = 24 * 60 * 60_000
let state = (value: string) => ({ cookies: [], storage: { session: value } })
let yes = () => Promise.resolve(true)

let saving = () => {
  let env = {
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
  } as unknown as ConnectionEnv
  let { browserVault } = browserSignIns({
    erasures: () => undefined,
  } as unknown as BrowserSignInHost<ConnectionEnv>)
  let time = { now: Date.now() }
  let vault = browserVault(env)
  return { time, vault, saved: savedSignIns(vault, () => time.now) }
}

let forgotten = saving()
test('a sign-in saved after one was forgotten is restored', async () => {
  let { saved } = forgotten
  let revision = mint()
  await saved.remember(revision, state('old'), yes)
  await saved.forget(revision)
  equal(await saved.remembered(revision), undefined)
  await saved.remember(revision, state('new'), yes)
  equal(await saved.remembered(revision), state('new'))
})

let expired = saving()
test('a sign-in saved after one expired is restored', async () => {
  let { saved, time } = expired
  let revision = mint()
  await saved.remember(revision, state('old'), yes)
  time.now += 8 * DAY
  equal(await saved.remembered(revision), undefined)
  await saved.remember(revision, state('new'), yes)
  equal(await saved.remembered(revision), state('new'))
})

let single = saving()
test('a browser value kept under an id of its own stays erased', async () => {
  let { vault } = single
  let id = mint()
  await vault.keep(id, 'Active browser checkpoint', { at: 1 })
  await vault.erase([id])
  await vault.keep(id, 'Active browser checkpoint', { at: 2 })
  equal(await vault.read(id), undefined)
})
