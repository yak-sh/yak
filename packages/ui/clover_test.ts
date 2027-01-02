import { assert, assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { cloverLight } from './clover.ts'
import { native, stylesheet } from './kit.ts'
import { linenLight } from './linen.ts'
import { dressed } from './routes.ts'

for (
  let [theme, skin, light] of [
    ['clover', 'clover', cloverLight],
    ['linen', 'pencil', linenLight],
  ] as const
) {
  test(`the ${skin} guide and native controls share both schemes`, async () => {
    let { c } = dressed(theme, skin)
    let css = await stylesheet(c)
    assert(css.includes('paper.webp'))
    assertEquals(css.includes('pencil.svg'), skin === 'pencil')
    let pairs = [...css.matchAll(/--([\w-]+): light-dark\((#\w+), (#\w+)\)/g)]
    for (let [i, colors] of [light, c.theme.colors].entries()) {
      let web = Object.fromEntries(pairs.map((p) => [p[1], p[i + 2]]))
      let phone = native({ ...c, theme: { ...c.theme, colors } })
      assertEquals(phone['Tabs_Tab-on'].color, web.accent)
      assertEquals(phone['Button-go'].backgroundColor, web.accent)
      assertEquals(phone['Button-go'].borderColor, web.accent)
      assertEquals(phone.Transcript_Bubble.backgroundColor, web.bubble)
      assertEquals(phone.Card.backgroundColor, web.card)
      assertEquals(phone.Field.color, web.text)
      assertEquals(phone.Field.backgroundColor, web.surface)
      assert(String(phone.Field.boxShadow).includes('inset'))
      for (let part of ['Select', 'Select_Button']) {
        assertEquals(phone[part].backgroundColor, phone.Button.backgroundColor)
        assertEquals(phone[part].borderRadius, phone.Button.borderRadius)
        assertEquals(phone[part].boxShadow, phone.Button.boxShadow)
        assertEquals(phone[part].textAlign, 'left')
      }
      assertEquals(phone.Select_Native.backgroundColor, 'transparent')
    }
  })
}
