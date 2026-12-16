import { clock, equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { flash, mark } from './highlight-target.ts'

test('a linked destination stays highlighted briefly and can be dismissed early', async () => {
  let { document } = parseHTML('<html><body><p>Destination</p></body></html>')
  let target = document.querySelector('p')!
  let time = clock()
  let stop = flash(target, time)
  await time.advance(1000)
  equal(target.hasAttribute(mark), true)
  stop()
  equal(target.hasAttribute(mark), false)
  flash(target, time)
  await time.advance(1000)
  equal(target.hasAttribute(mark), true)
  await time.advance(2000)
  equal(target.hasAttribute(mark), false)
})
