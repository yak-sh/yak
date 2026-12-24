import { equal, test } from '@yaks/testing'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { updateResults } from './jump-updates.ts'
import { updateFilter } from '@yaks/dashboard/update-rows'
import { cardsView } from '@yaks/dashboard/updates-view'
import { cards as drawing } from './update-cards.ts'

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
  equal(hit.subtitle, '\x01budget\x02 \x01&\x02 \x01#5\x02')
  let url = new URL(hit.href, 'https://yaks.app')
  equal(url.pathname, '/manage/gallery/updates')
  let filter = updateFilter(url.searchParams)
  equal(filter, { q })
  let cards = cardsView(
    drawing,
    { person: 'me', spaces: [space], apex: url.host, filter },
    [update],
    () => [],
  )
  let { document } = parseHTML(renderToStaticMarkup(cards))
  equal(document.querySelector(url.hash)?.getAttribute('data-key'), update.eid)
  let [heading] = updateResults('meeting', [update])
  equal(heading.subtitle, 'gallery')
  let [phrase] = updateResults('"all updates"', [{
    ...update,
    words: 'All the details in the updates. Show All updates here.',
  }])
  equal(phrase.subtitle, '…updates. Show \x01All updates\x02 here.')
  let link = new URL(phrase.href, url)
  equal(updateFilter(link.searchParams), { q: '"all updates"' })
  equal(link.hash, url.hash)
})

test('a hit inside a friend’s message shows the match underneath its subject', () => {
  let [hit] = updateResults('x.4', [{
    space: { eid: 's', slug: 'gallery', operator: 'Elihu' },
    eid: 'call',
    at: '2026-11-01T00:00:00Z',
    subject: 'Message from Kit',
    words: 'An earlier way to ship. '.repeat(30) + 'Use box.42 for shipping.',
    message: { friend: 'kit', name: 'Kit', said: [] },
    needs: false,
    unread: true,
    dismissed: false,
  }])
  equal(hit.title, 'Message from Kit')
  equal(hit.group, 'Message')
  equal(hit.subtitle, '…ship. Use bo\x01x.4\x022 for shipping.')
})
