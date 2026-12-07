import { equal, suite } from '@yaks/testing'
import { COLD, coldReader, odd } from './mod.ts'

let page = {
  text: 'Wren’s Stall\nSold out marks come straight from the stall.\nOrder',
  for: 'my farm stand',
}
let said = (...lines: string[]) =>
  JSON.stringify({ odd: lines.map((line) => ({ line, why: 'odd' })) })

suite('a cold reader', ({ it }) => {
  it('is shown only its instructions and the page', async () => {
    let asked: string[] = []
    await coldReader((instructions, text) => {
      asked.push(instructions, text)
      return Promise.resolve(said())
    })(page)
    equal(asked, [
      COLD,
      'The page is for: my farm stand\n\nThe page:\n' + page.text,
    ])
  })

  it('names the lines the page holds, however the reply spaces or quotes them', () =>
    equal(
      odd(
        'Here: ' + said('  “sold out marks come  straight from the stall.”'),
        page,
      ).map((o) => o.line),
      ['sold out marks come  straight from the stall.'],
    ))

  it('names nothing the page does not hold, nor from a reply it cannot read', () => {
    equal(odd(said('We never sell your data.'), page), [])
    equal(odd('nothing odd', page), [])
    equal(odd('{"odd": "none"}', page), [])
  })

  it('asks nothing of a page with no text', async () => {
    let asked = 0
    let read = coldReader(() => Promise.resolve(String(++asked)))
    equal(await read({ text: ' \n' }), [])
    equal(asked, 0)
  })
})
