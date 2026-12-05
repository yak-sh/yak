// The panel's ticket: carried on every request, renewed once it is spent.
import { equal, test } from '@yaks/testing'
import { RENEW_EARLY, ticketed } from './operator-panel.ts'

let until = 10_000
let panel = async (now: number, status = 200) => {
  let sent: string[] = [], spent: string[] = []
  let { fetch } = ticketed(
    't',
    until,
    () => spent.push(sent.length ? 'after' : 'before'),
    (_, init) => {
      sent.push(new Headers(init?.headers).get('authorization')!)
      return Promise.resolve(new Response(null, { status }))
    },
    () => now,
  )
  await fetch('https://yaks.app/x')
  return { sent, spent }
}

test('a ticket in its time rides as the bearer and asks for nothing', async () => {
  equal(await panel(0), { sent: ['Bearer t'], spent: [] })
})

test('a ticket is spent by the clock before a request, or by a 401 after it', async () => {
  equal((await panel(until * 1000 - RENEW_EARLY)).spent, ['before'])
  equal((await panel(0, 401)).spent, ['after'])
})
