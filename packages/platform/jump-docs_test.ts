import { equal, test } from '@yaks/testing'
import { publicPages } from './jump-docs.ts'

test('public routes and guide subjects retain the addresses they are served at', () => {
  let hits = publicPages(
    ['/', '/help', '/'],
    [{ path: '/docs', title: 'Documentation · site', description: 'Manual' }],
    [{ slug: 'mail', title: 'Email', brief: 'SMTP', description: 'Inboxes' }],
    (slug) => `/guide/${slug}`,
  )
  equal(hits.map((p) => [p.title, p.href]), [
    ['Home', '/'],
    ['Help', '/help'],
    ['Style guide', '/style-guide'],
    ['Documentation', '/docs'],
    ['Email', '/guide/mail'],
  ])
  equal(hits.find((p) => p.keywords?.includes('SMTP'))?.href, '/guide/mail')
})
