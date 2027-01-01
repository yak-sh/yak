import { equal, test } from '@yaks/testing'
import type { Keeping, Mark } from './number-host.ts'
import { minutes } from './number-upkeep.ts'
import type { Call } from './numbers.ts'

let call = (id: string, minute: string): Call => ({
  id,
  at: `2027-01-01T12:${minute}:00.000Z`,
  seconds: 60,
  cost: 0.008,
})

test('out-of-order carrier records charge once without moving the line cursor backwards', async () => {
  let now = new Date('2027-01-01T13:00:00Z')
  let line = {
    number: '+18665550100',
    via: 'telnyx',
    space: 'space',
    at: '2027-01-01T12:00:00.000Z',
  }
  let ledger: Mark[] = []
  let dollars = 0
  let records = [call('first', '20')]
  let host = {
    query: () =>
      Promise.resolve([{ entity: { eid: 'line' }, phone_line: line }]),
    phone: () =>
      Promise.resolve({
        numbers: () => ({
          callOverlap: 86_400_000,
          calls: (_number: string, since: string) =>
            Promise.resolve(records.filter((c) => c.at > since)),
        }),
      }),
    spendLine: (_line: unknown, _now: Date, amount: number, mark: Mark) => {
      ledger.push(mark)
      Object.assign(line, {
        called: mark.through,
        call_marks: mark.calls?.through,
      })
      dollars += amount
      return Promise.resolve(true)
    },
  } as unknown as Keeping
  equal(await minutes(host, now), 1)
  records.unshift(call('late', '10'), call('same-time', '20'))
  equal(await minutes(host, now), 2)
  equal(await minutes(host, now), 0)
  equal(ledger.map((mark) => mark.through), [records[2].at, records[2].at])
  equal(dollars, 0.03)
})
