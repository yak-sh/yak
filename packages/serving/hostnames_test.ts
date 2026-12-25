import { equal, test } from '@yaks/testing'
import { type Attached, type Hostnames, hostnames } from './hostnames.ts'

let lent = (
  domain: Attached | null,
  look: Hostnames['look'] = () => Promise.resolve(),
): Hostnames => ({
  env: { APEX: 'yaks.app' },
  domain: () => () => Promise.resolve(domain),
  look,
  handoff: () => Promise.resolve(new Response('handoff')),
  guide: () => Promise.resolve(new Response('guide')),
  lost: () => new Response('lost', { status: 404 }),
  provisioning: (name, stage) =>
    new Response(`${name} ${stage}`, { status: 503 }),
})

let ask = (l: Hostnames, path = '/') =>
  hostnames(l)(
    new Request(`https://shop.example.com${path}`),
    'shop.example.com',
    { space: null } as never,
    () => Promise.resolve(new Response('apex')),
  )

let said = async (l: Hostnames, path?: string) => {
  let answer = await ask(l, path)
  if (!(answer instanceof Response)) throw new Error('routed on')
  return [answer.status, await answer.text()]
}

let attached = (host: object): Attached => ({
  host: {
    eid: 'host',
    name: 'shop.example.com',
    stage: null,
    verified: null,
    verification: null,
    to: null,
    ...host,
  },
  target: { space: 'kay', app: 'shop' } as never,
})

test('a domain the directory never heard of waits on every path', async () => {
  for (let path of ['/', '/menu.html']) {
    equal(await said(lent(null), path), [503, 'shop.example.com pending'])
  }
})

test('a domain its provider stopped serving says so', async () => {
  equal(await said(lent(attached({ stage: 'error' }))), [
    503,
    'shop.example.com error',
  ])
})

test('a domain marked active routes to its app, asking no provider', async () => {
  let asked = 0
  let answer = await ask(lent(attached({ stage: 'active' }), () => {
    asked++
    return Promise.resolve()
  }))
  equal([typeof answer, asked], ['function', 0])
})
