import { equal, test } from '@yaks/testing'
import { ran } from './receipt.ts'

let began = new Date('2027-01-05T23:50:00Z')

test("a copy's receipt goes to the config's tracker, for the night it began in", async () => {
  let posted: unknown[] = []
  let go = (async (input, init) => {
    let request = new Request(input, init)
    posted.push(request.url, await request.json())
    return Response.json({ ok: true })
  }) as typeof fetch
  let remote = { url: 'https://tracker.example', secret: 'scratch' }
  await ran(
    { db: ':memory:', plugins: [{ use: '@yaks/tracker', with: { remote } }] },
    'offsite',
    'complete',
    began,
    go,
  )
  await ran({ plugins: ['@yaks/tracker'] }, 'offsite', 'complete', began, go)
  equal(posted, [
    'https://tracker.example/backup/receipt?scope=platform',
    { copy: 'offsite', night: '2027-01-05', status: 'complete' },
  ])
})
