import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DrawnAt } from '@yaks/ui/Time'
import { Helping } from './operator-aside.ts'

let since = '2026-12-23T15:42:41.000Z'
let work = {
  session: 'helper',
  title: 'Wait and reply check',
  standing: 'running' as const,
  step: 'Thinking…',
  since,
}

test('a helper’s card reads how long it has run from the page’s clock', () => {
  let after = (seconds: number) =>
    parseHTML(renderToStaticMarkup(
      h(
        DrawnAt.Provider,
        { value: Date.parse(since) + seconds * 1000 },
        h(Helping, { work }),
      ),
    )).document.querySelector('time')?.textContent
  equal([after(5), after(39)], ['5s', '39s'])
})
