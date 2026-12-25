import { equal, test } from '@yaks/testing'
import { jump } from '@yaks/ux/jump'
import { publicPages } from './jump-docs.ts'

test('pages show their location or summary and guide subjects match both brief and description', async () => {
  let hits = publicPages(
    ['/', '/help', '/'],
    [{ path: '/docs', title: 'Documentation · site', description: 'Manual' }],
    [{ slug: 'mail', title: 'Email', brief: 'SMTP', description: 'Inboxes' }],
    (slug) => `/guide/${slug}`,
  )
  equal(hits.filter((p) => p.href == '/').length, 1)
  equal(hits.slice(1).map((p) => [p.title, p.href, p.subtitle]), [
    ['Help', '/help', undefined],
    ['Style guide', '/style-guide', undefined],
    ['Documentation', '/docs', 'Manual'],
    ['Email', '/guide/mail', 'SMTP'],
  ])
  let search = jump([{ list: () => hits }])()
  for (let query of ['SMTP', 'Inboxes']) {
    await search(query, new AbortController().signal, (rows) => {
      equal(rows.map((r) => r.href), ['/guide/mail'])
      if (query == 'Inboxes') {
        equal(rows[0].fullText, true)
        equal(rows[0].subtitle, '\x01Inboxes\x02')
      }
    })
  }
})
