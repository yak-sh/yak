import { assert, assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { cloverLight } from './clover.ts'
import { native, stylesheet } from './kit.ts'
import { dressed } from './routes.ts'

test('the Clover guide and native kit share both schemes, including active controls and messages', async () => {
  let { c } = dressed('clover', 'clover')
  let css = await stylesheet(c)
  assert(css.includes('paper.webp'))
  assert(!css.includes('pencil.svg'))
  let pairs = [...css.matchAll(/--([\w-]+): light-dark\((#\w+), (#\w+)\)/g)]
  for (let [i, colors] of [cloverLight, c.theme.colors].entries()) {
    let web = Object.fromEntries(pairs.map((p) => [p[1], p[i + 2]]))
    let phone = native({ ...c, theme: { ...c.theme, colors } })
    assertEquals(phone['Tabs_Tab-on'].color, web.accent)
    assertEquals(phone['Button-go'].backgroundColor, web.accent)
    assertEquals(phone.Transcript_Bubble.backgroundColor, web.bubble)
    assertEquals(phone.Card.backgroundColor, web.card)
    assertEquals(phone.Field.color, web.text)
  }
})
