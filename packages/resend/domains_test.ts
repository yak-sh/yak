// A mail domain set up, read and removed through Resend's Domains API, by
// its name alone.
import { system } from '@yaks/fp'
import { equal, test, throws } from '@yaks/testing'
import { ramVault } from '@yaks/secrets'
import { domains, sendingKeys } from './domains.ts'
import { mailDomains } from './graph.ts'
import { domainsApi } from './testing.ts'

let made = (token = 'full-access') => {
  let api = domainsApi()
  return { api, mail: domains({ token, fetch: api.fetch }) }
}

let rows = (
  d?: { records: { type: string; name: string; arrived: boolean }[] },
) =>
  d?.records.map((r) =>
    `${r.type} ${r.name} ${r.arrived ? 'arrived' : 'waiting'}`
  )

test('a subdomain is set up for both ways, its records named in full', async () => {
  let { api, mail } = made()
  let domain = await mail.setup('ada.yaks.app')
  equal(domain.name, 'ada.yaks.app')
  equal(rows(domain), [
    'TXT resend._domainkey.ada.yaks.app waiting',
    'MX send.ada.yaks.app waiting',
    'TXT send.ada.yaks.app waiting',
    'CNAME rsend.ada.yaks.app waiting',
    'MX ada.yaks.app waiting',
  ])
  equal(domain.records[4].value, 'receive.forge.rmta.net')
  equal(domain.records[4].priority, 10)
  equal([...api.held.values()][0].capabilities, {
    sending: 'enabled',
    receiving: 'enabled',
  })
  // Setting it up again answers it as it is.
  equal(await mail.setup('ada.yaks.app'), domain)
  equal(api.held.size, 1)
})

test('two setups at once answer the one domain', async () => {
  let { api, mail } = made()
  let [a, b] = await Promise.all([
    mail.setup('ada.yaks.app'),
    mail.setup('ada.yaks.app'),
  ])
  equal(a.name, b.name)
  equal(api.held.size, 1)
})

test('an apex domain receives at its own name', async () => {
  let { mail } = made()
  let domain = await mail.setup('nottawa.org')
  equal(domain.records.map((r) => r.name), [
    'resend._domainkey.nottawa.org',
    'send.nottawa.org',
    'send.nottawa.org',
    'rsend.nottawa.org',
    'nottawa.org',
  ])
})

test('a domain set up to send only is turned to receive too', async () => {
  let { api, mail } = made()
  await api.fetch('https://api.resend.com/domains', {
    method: 'POST',
    headers: { authorization: 'Bearer full-access' },
    body: JSON.stringify({ name: 'bob.yaks.app' }),
  })
  equal((await mail.setup('bob.yaks.app')).records.length, 5)
  equal([...api.held.values()][0].capabilities.receiving, 'enabled')
})

test('a read checks again only while nothing is being checked', async () => {
  let { api, mail } = made()
  equal(await mail.read('ada.yaks.app'), undefined)
  await mail.setup('ada.yaks.app')
  api.calls.length = 0
  equal(
    rows(await mail.read('ada.yaks.app'))?.[0],
    'TXT resend._domainkey.ada.yaks.app waiting',
  )
  await mail.read('ada.yaks.app')
  equal(api.calls.filter((c) => c.endsWith('/verify')).length, 1)
  api.arrive('ada.yaks.app')
  let read = await mail.read('ada.yaks.app')
  equal(read?.records.every((r) => r.arrived), true)
  equal(api.calls.filter((c) => c.endsWith('/verify')).length, 1)
})

test('removing deletes the domain, and removing it again does nothing', async () => {
  let { api, mail } = made()
  await mail.setup('ada.yaks.app')
  await mail.setup('bob.yaks.app')
  await mail.remove('ada.yaks.app')
  await mail.remove('ada.yaks.app')
  equal([...api.held.values()].map((d) => d.name), ['bob.yaks.app'])
})

test("a refusal says Resend's code and message", async () => {
  await throws(
    () => made('sending-only').mail.setup('ada.yaks.app'),
    'Resend refused to list domains (HTTP 401 restricted_api_key): This API key is restricted to only send emails',
  )
  await throws(
    () => made().mail.setup('*.yaks.app'),
    'Resend refused to set up *.yaks.app (HTTP 422 validation_error): The `name` field is invalid',
  )
})

test('the lent domains wait for their key, read at every call', async () => {
  let api = domainsApi()
  let options: { domains?: { token?: string }; fetch?: typeof api.fetch } = {
    fetch: api.fetch,
  }
  let { resend: lent } = mailDomains(null, options)
  equal(
    lent.waiting?.(),
    'waiting for credentials: Resend mail domains need `domains.token`',
  )
  await throws(() => lent.setup('ada.yaks.app'), lent.waiting!()!)
  options.domains = { token: 'full-access' }
  equal(lent.waiting?.(), undefined)
  equal((await lent.setup('ada.yaks.app')).name, 'ada.yaks.app')
})

test('the box retries one scoped sending key until the Worker receives it', async () => {
  let { api, mail } = made()
  let name = 'ada.yaks.app'
  await mail.setup(name)
  let [domain] = api.held.values()
  let minted: unknown[] = [], revoked: string[] = []
  let vault = ramVault()
  let keys = sendingKeys({
    token: 'full-access',
    fetch: (url, init) => {
      let path = new URL(url).pathname
      if (!path.startsWith('/api-keys')) return api.fetch(url, init)
      if (init.method == 'POST') {
        minted.push(JSON.parse(String(init.body)))
        return Promise.resolve(Response.json({ id: 'key-id', token: 'scoped' }))
      }
      if (init.method == 'DELETE') revoked.push(path)
      return Promise.resolve(Response.json({ data: [] }))
    },
  }, vault)
  equal(await keys.pending(name), 'scoped')
  equal(await keys.pending(name), 'scoped')
  equal(minted, [{
    name: `yak:${domain.id}`,
    permission: 'sending_access',
    domain_id: domain.id,
  }])
  await keys.acknowledged(name)
  equal(vault.all().map(([, key]) => JSON.parse(key.value ?? '{}')), [
    { id: 'key-id' },
  ])
  equal(vault.trash(), [])
  await keys.remove(name)
  await keys.remove(name)
  equal(revoked, ['/api-keys/key-id'])
})

test('a read Resend fails on its side once is asked again, not a failure', async () => {
  let api = domainsApi(), waits: number[] = []
  let clock = {
    ...system,
    pause: (ms: number) => Promise.resolve(void waits.push(ms)),
  }
  await domains({ token: 'full-access', fetch: api.fetch }).setup(
    'ada.yaks.app',
  )
  let failing = 1
  let mail = domains({
    token: 'full-access',
    clock,
    fetch: (url, init) =>
      new URL(url).pathname.startsWith('/domains/') && init.method == 'GET' &&
        failing-- > 0
        ? Promise.resolve(Response.json(
          { name: 'application_error', message: 'Something went wrong' },
          { status: 500 },
        ))
        : api.fetch(url, init),
  })
  equal((await mail.read('ada.yaks.app'))?.name, 'ada.yaks.app')
  equal(waits.length, 1)
  failing = 3
  await throws(
    () => mail.read('ada.yaks.app'),
    'Resend refused to read ada.yaks.app (HTTP 500 application_error): Something went wrong',
  )
})

test('a setup that adds a domain is sent once, even when Resend fails it', async () => {
  let posts = 0
  let mail = domains({
    token: 'full-access',
    clock: { ...system, pause: () => Promise.resolve() },
    fetch: (_url, init) => {
      if (init.method == 'POST') posts++
      return Promise.resolve(
        init.method == 'POST'
          ? Response.json({ name: 'application_error' }, { status: 500 })
          : Response.json({ data: [] }),
      )
    },
  })
  await throws(
    () => mail.setup('ada.yaks.app'),
    'Resend refused to set up ada.yaks.app (HTTP 500 application_error)',
  )
  equal(posts, 1)
})
