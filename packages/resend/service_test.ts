import { ramVault } from '@yaks/secrets'
import { equal, lend, test } from '@yaks/testing'
import { busy, type Completion, completionStream } from './box-wire.ts'
import { domains } from './domains.ts'
import { service } from './service.ts'
import { domainsApi } from './testing.ts'

test('the box keeps its pending sending key until the response body confirms completion', async () => {
  let api = domainsApi()
  let name = 'mail.example.org'
  let token = 'full-access'
  await domains({ token, fetch: api.fetch }).setup(name)
  api.arrive(name)
  let vault = ramVault(), errors: unknown[] = []
  let host = {
    vault,
    report: (error: unknown) => {
      errors.push(error)
    },
  }
  let options = { box: { url: 'https://yak.example', secret: 'bridge', token } }
  let replies = ['\n', '\n{"ok":true}']
  let completions: Completion[] = [], minted = 0
  let restore = lend('fetch', (input: URL | string, init: RequestInit = {}) => {
    let url = new URL(input)
    if (url.hostname === 'yak.example') {
      if (init.method === 'GET') {
        return Promise.resolve(Response.json({
          jobs: [{
            id: `read/${name}`,
            job: { op: 'read', name },
            sender: true,
          }],
        }))
      }
      equal(new Headers(init.headers).get(completionStream), '1')
      completions.push(JSON.parse(String(init.body)))
      return Promise.resolve(new Response(replies.shift()))
    }
    if (url.pathname === '/api-keys') {
      if (init.method === 'POST') {
        minted++
        return Promise.resolve(Response.json({ id: 'key-id', token: 'scoped' }))
      }
      return Promise.resolve(Response.json({ data: [] }))
    }
    return api.fetch(String(url), init)
  })
  let keys = () => vault.all().map(([, key]) => JSON.parse(key.value ?? '{}'))
  try {
    await service(host, options)
    equal(errors.length, 1)
    equal(keys(), [{ id: 'key-id', token: 'scoped' }])
    await service(host, options)
    equal(errors.length, 1)
    equal(keys(), [{ id: 'key-id' }])
    equal(minted, 1)
    equal(completions, [completions[0], completions[0]])
  } finally {
    restore()
  }
})

test('the box polls again without a report when the Worker is busy, and reports any other failure', async () => {
  let options = { box: { url: 'https://yak.example', secret: 'bridge' } }
  for (
    let [reply, reports] of [
      [busy, 0],
      [() => new Response(null, { status: 503 }), 1],
      [() => new Response(null, { status: 500 }), 1],
    ] as const
  ) {
    let errors: unknown[] = []
    let restore = lend('fetch', () => Promise.resolve(reply()))
    try {
      let report = (error: unknown) => void errors.push(error)
      await service({ vault: ramVault(), report }, options)
    } finally {
      restore()
    }
    equal(errors.length, reports)
  }
})
