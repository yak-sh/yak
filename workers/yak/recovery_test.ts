// A space's recovery keys over the in-process platform, with the D1 stand-in
// as its vault and a software authenticator: who may choose them, how long a
// change waits, who is told, and what an export opens to.
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { generateIdentity, identityToRecipient } from 'age-encryption'
import { d1 } from '../../packages/d1/testing.ts'
import type { D1Like } from '@yaks/d1'
import { mint } from '@yaks/graph'
import { fromBase64 } from '@yaks/fp'
import { authenticator } from '@yaks/passkey/testing'
import { enrolled } from '@yaks/passkey'
import type { Said } from '@yaks/connections/connection-acts'
import { KERNEL } from '@yaks/store/meta'
import { enrollment } from '@yaks/identity/passkeys'
import { recoveryAt, WAIT } from '@yaks/connections/recovery'
import { vaultOf } from '@yaks/connections/vault'
import { line } from '@yaks/query'
import { ramVault, secretEid } from '@yaks/secrets'
import { opened, restored } from '@yaks/secrets/export'
import { clock, test } from '@yaks/testing'
import { connecting, exportOf } from './connections.ts'
import { directory, over } from './directory.ts'
import type { Who } from '@yaks/platform/caller'
import { meta } from './speaks.ts'
import { heldEid, preparedPlatform } from './testing.ts'

let KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))
let SECRET = 'a recovery probe secret'
let RP = { id: 'yaks.app', name: 'yaks.app', origin: 'https://yaks.app' }

let key = async () => {
  let identity = await generateIdentity()
  return { identity, recipient: await identityToRecipient(identity) }
}

// A space with two owners, Ada holding a passkey added `WAIT` ago.
let setup = async (store = 'ada') => {
  let time = clock(Date.now())
  let p = preparedPlatform(SECRET, {
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: KEY,
    CLOCK: time,
  })
  let at = meta(p.env)
  let [ada, bea] = [mint(), mint()]
  let person = (eid: string, name: string) => ({
    entity: { eid },
    person: {},
    doc: { title: name },
    email: { address: `${name.toLowerCase()}@example.com` },
  })
  let slug = store == 'yak' ? 'yak' : 'ada'
  await at.apply([{
    entity: { eid: '$space' },
    doc: { title: 'Ada' },
    space: { slug, store },
  }], KERNEL)
  let dir = directory({ fetch: over(at) })
  let space = (await dir.space(slug))!
  await at.apply([
    person(ada, 'Ada'),
    person(bea, 'Bea'),
    ...[ada, bea].map((who) => ({
      entity: { eid: mint() },
      member: { space: space.eid, person: who, role: 'owner' },
    })),
  ], KERNEL)
  let enroll = async (who: string) => {
    let device = await authenticator(RP.origin, who)
    let made = await device.create({ challenge: 'c', rp: RP } as never)
    await at.apply(
      [enrollment(await enrolled(made, RP, 'c'), who)],
      KERNEL,
    )
    return device
  }
  let device = await enroll(ada)
  let post = async (fields: Record<string, string>, who: Partial<Who> = {}) => {
    let form = new FormData()
    for (let [k, v] of Object.entries(fields)) form.set(k, v)
    return await connecting(
      new Request('https://yaks.app/manage/connections'),
      p.env,
      space,
      { person: ada, role: 'owner', ...who },
      form,
    ) as Said
  }
  // The passkey's answer to what was asked, sent back as the page sends it.
  let confirm = async (asked: Said, d = device, who: Partial<Who> = {}) =>
    await post({
      do: 'recovery-change',
      held: asked.passkey!.held,
      passkey: JSON.stringify(await d.get(asked.passkey!.options as never)),
    }, who)
  let change = async (fields: Record<string, string>) => {
    await time.advance(1000)
    return await confirm(await post({ do: 'recovery-ask', ...fields }))
  }
  let keys = () => recoveryAt(p.env, (q) => at.query(q as never), space.eid)
  let letters = async () =>
    (await at.query(line`.deliver&.mail&?doc`))
      .map((b) => (b.doc as { title: string }).title)
  let file = async (role = 'owner') =>
    await (await exportOf(p.env, space, { person: ada, role } as Who))?.text()
  return {
    p,
    at,
    time,
    space,
    ada,
    bea,
    enroll,
    post,
    confirm,
    change,
    keys,
    letters,
    file,
  }
}

test('the first recovery key takes a passkey, stands at once and mails every owner', async () => {
  let s = await setup()
  await s.time.advance(WAIT)
  let one = await key()
  assertEquals(await s.file(), undefined)
  let asked = await s.post({ do: 'recovery-ask', add: one.recipient })
  assert(asked.passkey)
  assertEquals((await s.keys()).recipients, [])
  let said = await s.confirm(asked)
  assertEquals(said.no, false, said.say)
  assertEquals(await s.keys(), { recipients: [one.recipient] })
  assertEquals((await s.letters()).length, 2)
  // An answer already used confirms nothing again.
  assertEquals((await s.confirm(asked)).no, true)
})

test('a passkey just added waits before the first key it sets can open anything', async () => {
  let s = await setup()
  let one = await key()
  assertEquals((await s.change({ add: one.recipient })).no, false)
  assertEquals((await s.keys()).recipients, [])
  assertEquals(await s.file(), undefined)
  await s.time.advance(WAIT)
  assertEquals((await s.keys()).recipients, [one.recipient])
  assert(await s.file())
})

test('a replacement waits 72 hours, and exports use the old key until then', async () => {
  let s = await setup()
  await s.time.advance(WAIT)
  let [was, next] = [await key(), await key()]
  await s.change({ add: was.recipient })
  assertEquals((await s.change({ add: next.recipient })).no, false)
  assertEquals((await s.change({ remove: was.recipient })).no, false)
  assertEquals((await s.keys()).next?.recipients, [next.recipient])
  let early = (await s.file())!
  assert(await opened(early, was.identity))
  assertEquals(await opened(early, next.identity).catch(() => null), null)
  await s.time.advance(WAIT)
  assertEquals(await s.keys(), { recipients: [next.recipient] })
  let late = (await s.file())!
  assert(await opened(late, next.identity))
  assertEquals(await opened(late, was.identity).catch(() => null), null)
  // The next change builds on the one that waited.
  let third = await key()
  await s.change({ add: third.recipient })
  assertEquals((await s.keys()).recipients, [next.recipient])
})

test('any owner cancels a change that waits, and every owner is told', async () => {
  let s = await setup()
  await s.time.advance(WAIT)
  let [was, next] = [await key(), await key()]
  await s.change({ add: was.recipient })
  await s.change({ add: next.recipient })
  let told = (await s.letters()).length
  let said = await s.post({ do: 'recovery-cancel' }, { person: s.bea })
  assertEquals(said.no, false, said.say)
  await s.time.advance(WAIT)
  assertEquals(await s.keys(), { recipients: [was.recipient] })
  assertEquals((await s.letters()).length, told + 2)
})

test('nothing but the asking owner’s own passkey, over that change, changes the keys', async () => {
  let s = await setup()
  await s.time.advance(WAIT)
  let one = await key()
  let ask = { do: 'recovery-ask', add: one.recipient }
  for (let who of [{ role: 'editor' }, { agent: 'claude' }] as Partial<Who>[]) {
    assertEquals((await s.post(ask, who)).no, true)
  }
  // Bea has no passkey, then answers Ada's request with one of her own.
  assertStringIncludes((await s.post(ask, { person: s.bea })).say, 'passkey')
  let beas = await s.enroll(s.bea)
  let asked = await s.post(ask)
  assertEquals((await s.confirm(asked, beas)).no, true)
  assertEquals((await s.confirm(asked, beas, { person: s.bea })).no, true)
  // One asked before the keys changed, and one left open too long.
  let two = await key()
  await s.change({ add: two.recipient })
  await s.time.advance(1000)
  assertEquals((await s.confirm(asked)).no, true)
  let slow = await s.post(ask)
  await s.time.advance(6 * 60 * 1000)
  assertEquals((await s.confirm(slow)).no, true)
  assertEquals(await s.keys(), { recipients: [two.recipient] })
  // A key that is none, and the last one.
  assertEquals((await s.post({ ...ask, add: 'age1nope' })).no, true)
  let last = { do: 'recovery-ask', remove: two.recipient }
  assertEquals((await s.post(last)).no, true)
})

test('a space’s export holds its own keys alone, with no salt', async () => {
  let s = await setup()
  await s.time.advance(WAIT)
  let one = await key()
  await s.change({ add: one.recipient })
  let paste = {
    do: 'add',
    integration: 'Weather',
    hosts: 'api.weather.test',
    key: 'the weather key',
  }
  assertEquals((await s.post(paste)).no, false)
  let vault = vaultOf(s.p.env)
  await vault.seal(secretEid('connection:other'), {
    name: 'connection:other',
    handle: 'yak_secret_other',
    value: 'another space’s key',
  })
  let whole = await opened((await s.file())!, one.identity)
  assertEquals(whole.salt, undefined)
  assertEquals(whole.worker, undefined)
  assertEquals(
    whole.secrets.flatMap(([, v]) => v.value ?? []),
    ['the weather key'],
  )
  // What the key was given for travels with it.
  assertStringIncludes(JSON.stringify(whole.secrets), 'api.weather.test')
  assertEquals(await s.file('editor'), undefined)
})

test('the platform’s own export brings back its vault and the Worker’s secrets', async () => {
  let s = await setup('yak')
  await s.time.advance(WAIT)
  let one = await key()
  await s.change({ add: one.recipient })
  await s.at.apply([{
    entity: { eid: heldEid('broker nango') },
    secret: { name: 'broker nango', value: 'the broker key' },
  }], KERNEL)
  let next = ramVault()
  let whole = await restored(next, (await s.file())!, one.identity)
  assertEquals(whole.worker?.VAULT_KEY, KEY)
  assertEquals(whole.worker?.SESSION_SECRET, SECRET)
  assertEquals(await next.salt(), await vaultOf(s.p.env).salt())
  assertEquals(fromBase64(whole.salt!), await vaultOf(s.p.env).salt())
  assertEquals(
    (await next.read(heldEid('broker nango')))?.value,
    'the broker key',
  )
  // The key that opens the vault is not kept in one.
  assert(!JSON.stringify(next.all()).includes(KEY))
})
