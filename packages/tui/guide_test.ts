import { assert, assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { skins } from '@yaks/ui'
import { mount } from './testing.ts'
import { terminalGuide } from './guide.ts'

test('terminal guide switches skins and themes without losing its place', async () => {
  let guide = terminalGuide()
  let app = await mount(guide.App, 100, 35, guide.sheet())
  try {
    assertEquals(guide.sheet().Button.bold, undefined)
    for (let name of [...Object.keys(skins), 'base']) {
      assert(app.text().includes(`s skin (${name})`))
      if (name == 'ledger') {
        assertEquals(guide.sheet().Button.bold, true)
        let color = guide.sheet().Button.fg
        await app.send('t')
        assert(guide.sheet().Button.fg != color)
        assertEquals(guide.sheet().Button.bold, true)
      }
      if (name == 'base') assertEquals(guide.sheet().Button.bold, undefined)
      await app.send('s')
    }
    assert(app.text().includes('s skin (paper)'))
  } finally {
    app.free()
  }
})
