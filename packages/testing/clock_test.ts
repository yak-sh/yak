// Time advances through due callbacks without timer delays.
import { clock, equal, test, throws } from '@yaks/testing'

test('clock advances callbacks in order and cancels scheduled work', async () => {
  let time = clock(100)
  let seen: number[] = []
  time.after(20, () => {
    seen.push(time.now())
  })
  let cancel = time.after(5, () => {
    seen.push(-1)
  })
  time.after(10, () => {
    seen.push(time.now())
  })
  cancel()
  await time.advance(15)
  equal(seen, [110])
  equal(time.now(), 115)
  await time.advance(10)
  equal(seen, [110, 120])
  equal(time.now(), 125)
})

test('clock includes nested callbacks and preserves equal-time order', async () => {
  let time = clock()
  let seen: string[] = []
  time.after(5, async () => {
    seen.push('first')
    await Promise.resolve()
    time.after(0, () => {
      seen.push('nested')
    })
    time.after(2, () => {
      seen.push(`later ${time.now()}`)
    })
  })
  time.after(5, () => {
    seen.push('second')
  })
  await time.advance(7)
  equal(seen, ['first', 'second', 'nested', 'later 7'])
})

test('clock rejects backwards advances without changing time', async () => {
  let time = clock(10)
  await throws(() => time.advance(-1), 'nonnegative span')
  equal(time.now(), 10)
})

test('clock lets queued work set its timer before it advances', async () => {
  let time = clock()
  let rang = false
  void (async () => {
    await Promise.resolve()
    await Promise.resolve()
    time.after(5, () => {
      rang = true
    })
  })()
  equal(time.pending(), 0)
  await time.advance(5)
  equal([rang, time.pending()], [true, 0])
})

test('clock counts what is set and neither ran nor was cancelled', async () => {
  let time = clock()
  let cancel = time.after(5, () => {})
  time.after(10, () => {})
  equal(time.pending(), 2)
  cancel()
  equal(time.pending(), 1)
  await time.advance(10)
  equal(time.pending(), 0)
})

test('a stall passes the time at once and runs what fell due late, in order', () => {
  let time = clock()
  let ran: [string, number][] = []
  let cancel = () => {}
  time.after(20, () => void ran.push(['second', time.now()]))
  time.after(10, () => {
    ran.push(['first', time.now()])
    cancel()
  })
  cancel = time.after(30, () => void ran.push(['cancelled', time.now()]))
  time.after(200, () => void ran.push(['later', time.now()]))
  time.stall(100)
  equal(ran, [['first', 100], ['second', 100]])
  equal(time.pending(), 1)
})
