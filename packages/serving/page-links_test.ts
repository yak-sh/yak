// Which legacy page links a cleanup rewrites, and which it leaves.
import { equal, test } from '@yaks/testing'
import { type LinkRewriter, pageLinks } from './page-links.ts'

test('only links to this app’s own pages lose their extension', async () => {
  let files: Record<string, string> = {
    'nav.js': `a.href = 'news.html#lead'
a.href = 'https://outside.example/news.html'`,
    'news.html': '<h1 id="lead">News</h1>',
  }
  let { changes, skipped } = await pageLinks(
    Object.keys(files),
    {},
    ['https://ada.yaks.app/paper/'],
    false,
    (path) => Promise.resolve(files[path]),
    (): LinkRewriter => {
      throw new Error('no page here holds a link')
    },
    (text) => text,
  )
  equal(changes, [{
    path: 'nav.js',
    count: 1,
    content: files['nav.js'].replace('news.html#lead', 'news#lead'),
  }])
  equal(skipped, [{
    path: 'nav.js',
    href: 'https://outside.example/news.html',
    reason: 'outside this app',
  }])
})
