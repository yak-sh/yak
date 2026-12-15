import { equal, test } from '@yaks/testing'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { updateResults } from './jump-updates.ts'
import { updateFilter } from './update-rows.ts'
import { cardsView } from './updates-view.ts'

test('a search hit in archived notes opens the matching card in its space', () => {
  let space = { eid: 's', slug: 'gallery', operator: 'Elihu' }
  let q = 'budget & #5'
  let update = {
    space,
    eid: 'call',
    at: '2026-11-01T00:00:00Z',
    words: 'I kept the notes.',
    doc: { title: 'Meeting', body: q },
    needs: false,
    unread: false,
    dismissed: true,
  }
  let [hit] = updateResults(q, [update])
  equal(hit.title, 'Meeting')
  let url = new URL(hit.href, 'https://yaks.app')
  equal(url.pathname, '/manage/gallery/updates')
  let filter = updateFilter(url.searchParams)
  equal(filter, { q })
  let cards = cardsView(
    { person: 'me', spaces: [space], apex: url.host, filter },
    [update],
    () => [],
  )
  let { document } = parseHTML(renderToStaticMarkup(cards))
  equal(document.querySelector(url.hash)?.getAttribute('data-key'), update.eid)
})
