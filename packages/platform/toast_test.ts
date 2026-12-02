import { clock, equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { toast } from './toast.ts'

test('each confirmation leaves the live region after its own reading time', async () => {
  let { document } = parseHTML(
    '<!doctype html><html><head></head><body><div id="feedback" role="status"></div></body></html>',
  )
  let region = document.getElementById('feedback')!
  let time = clock()
  toast(region, 'First <name> saved.', time)
  await time.advance(2000)
  toast(region, 'Second name saved.', time)
  equal([...region.children].map((item) => item.textContent), [
    'First <name> saved.',
    'Second name saved.',
  ])
  await time.advance(2000)
  equal(region.textContent, 'Second name saved.')
  await time.advance(2000)
  equal(region.textContent, '')
})
