/** A Check draws words given as text in its Label, beside what it was
 * given as elements. */
import { equal, test } from '@yaks/testing'
import { createElement as h } from 'react'
import { renderToStaticMarkup as draw } from 'react-dom/server'
import { Check } from './Check.ts'

test("a Check's words given as text are its Label; elements stay as given", () => {
  equal(
    draw(h(
      Check,
      { mod: 'x' },
      h(Check.Input, { type: 'checkbox' }),
      'Show the badge',
      h(Check.Note, null, ' Seen by visitors'),
    )),
    '<label class="Check Check-x"><input type="checkbox" class="Check_Input"/>' +
      '<span class="Check_Label">Show the badge</span>' +
      '<span class="Check_Note"> Seen by visitors</span></label>',
  )
  equal(
    draw(h(Check, null, h('span', null, 'Own words'))),
    '<label class="Check"><span>Own words</span></label>',
  )
})
