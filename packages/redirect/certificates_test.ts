import { clock, equal, test } from '@yaks/testing'
import { certificates, type Standing } from './certificates.ts'

const MAP = 'projects/p/locations/global/certificateMaps/m'

// Certificate Manager in memory, with DNS and the load balancer as a test says.
let google = () => {
  let time = clock()
  let held = new Map<string, Record<string, unknown>>()
  let dns = new Set<string>()
  let serving = new Set<string>()
  let refusals: boolean[] = []
  let said: Record<string, Standing>[] = []
  let failed: string[] = []
  let send = (url: string, init?: RequestInit) => {
    let { pathname, searchParams } = new URL(url)
    let path = pathname.slice('/v1/'.length)
    if (init?.method == 'DELETE') {
      return Promise.resolve(
        held.delete(path)
          ? Response.json({})
          : new Response('', { status: 404 }),
      )
    }
    if (init?.method == 'POST') {
      let [id] = [...searchParams.values()]
      let name = `${path}/${id}`
      if (held.has(name)) {
        return Promise.resolve(new Response('', { status: 409 }))
      }
      let body = JSON.parse(String(init.body))
      held.set(name, {
        name,
        ...body,
        ...body.domain
          ? {
            dnsResourceRecord: {
              type: 'CNAME',
              name: `_acme-challenge_x.${body.domain}.`,
              data: `${body.domain}.proof.test.`,
            },
          }
          : {},
      })
      return Promise.resolve(Response.json({}))
    }
    if (path.endsWith('/certificates')) {
      return Promise.resolve(Response.json({
        certificates: [...held.values()].filter((v) => v.managed),
      }))
    }
    let at = held.get(path)
    return Promise.resolve(
      at ? Response.json(at) : new Response('', { status: 404 }),
    )
  }
  let run = certificates({
    map: MAP,
    send,
    points: (r) => Promise.resolve(dns.has(r.name)),
    serves: (name) => Promise.resolve(serving.has(name) && !refusals.shift()),
    report: (names) => Promise.resolve(void said.push(names)),
    failed: (e) => void failed.push((e as Error).message),
    clock: { ...time, pause: () => Promise.resolve() },
  })
  let kinds = () => [...held.keys()].map((k) => k.split('/').at(-2)!).sort()
  return { time, held, dns, serving, refusals, said, failed, run, kinds }
}
let proof = {
  type: 'CNAME',
  name: '_acme-challenge_x.ada.com',
  content: 'ada.com.proof.test',
}

test('a name is ready only once its record answers and the balancer serves it', async () => {
  let g = google()
  await g.run(['ada.com'])
  equal(g.kinds(), ['dnsAuthorizations'])
  g.dns.add(proof.name)
  await g.run(['ada.com'])
  equal(g.kinds(), [
    'certificateMapEntries',
    'certificates',
    'dnsAuthorizations',
  ])
  equal(g.said, [{ 'ada.com': { record: proof, ready: false } }])
  g.serving.add('ada.com')
  await g.run(['ada.com'])
  equal(g.said.at(-1), { 'ada.com': { record: proof, ready: true } })
  equal(g.failed, [])
})

test('a name served only some of the time is not ready', async () => {
  let g = google()
  g.dns.add(proof.name)
  g.serving.add('ada.com')
  g.refusals.push(false, false, true)
  await g.run(['ada.com'])
  equal(g.said.at(-1), { 'ada.com': { record: proof, ready: false } })
  await g.run(['ada.com'])
  equal(g.said.at(-1), { 'ada.com': { record: proof, ready: true } })
})

test('a name off the list a day loses its certificate and keeps its record', async () => {
  let g = google()
  g.dns.add(proof.name)
  g.held.set('projects/p/locations/global/certificates/by-hand', {
    name: 'projects/p/locations/global/certificates/by-hand',
    managed: { domains: ['hand.com'] },
  })
  await g.run(['ada.com'])
  let all = g.kinds()
  await g.time.advance(3_600_000)
  await g.run(['bea.com'])
  await g.time.advance(3_600_000)
  await g.run([])
  equal(g.kinds().filter((k) => k == 'certificates').length, 2)
  await g.time.advance(86_400_000)
  await g.run(['bea.com'])
  equal(all.length, 4)
  equal(g.kinds(), ['certificates', 'dnsAuthorizations', 'dnsAuthorizations'])
  equal(g.failed, [])
})
