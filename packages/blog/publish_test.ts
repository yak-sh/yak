import { digest } from '@yaks/graph/sha256'
import { equal, ok, test } from '@yaks/testing'
import { refresh } from './publish.ts'
import type { Row } from './posts.ts'

let blog = {
  base: 'https://example.com/home/',
  name: 'Example',
  description: 'Things we learned',
}
let post: Row = {
  doc: {
    title: 'A & B',
    body: '## Hello\n\nA [link](/about).\n\n<script>alert(1)</script>',
  },
  post: {
    kind: 'Breakdown',
    slug: 'first',
    summary: 'A < B.',
    x: 'PRIVATE X COPY',
    image: '/lead.png',
    alt: 'A garden',
  },
  posted: { at: '2026-12-28T20:00:00Z' },
}
let png = () => {
  let bytes = Uint8Array.from([
    137,
    80,
    78,
    71,
    13,
    10,
    26,
    10,
    0,
    0,
    0,
    13,
    73,
    72,
    68,
    82,
    0,
    0,
    4,
    176,
    0,
    0,
    2,
    118,
  ])
  return Promise.resolve(new Blob([bytes], { type: 'image/png' }))
}

test('publishing replaces revisions and removes unposted pages, not other files', async () => {
  let kept = new Map([['blog/static/keep.png', new Blob(['keep'])]])
  let files = {
    list: () => Promise.resolve([...kept.keys()].map((path) => ({ path }))),
    put: (path: string, file: Blob) => Promise.resolve(kept.set(path, file)),
    drop: (path: string) => Promise.resolve(kept.delete(path)),
    png: (card: string, w: number, h: number) => {
      equal([w, h], [1200, 630])
      ok(card.includes('first') || card.includes('A &amp; B'))
      return png()
    },
  }
  let draft = {
    ...post,
    doc: { title: 'PRIVATE DRAFT', body: 'Not yet' },
    posted: undefined,
  }
  await refresh(blog, [draft, post], files)
  let index = await kept.get('blog')!.text()
  let article = await kept.get('blog/first')!.text()
  let feed = await kept.get('blog/feed.xml')!.text()
  ok(index.includes('alt="A garden"'))
  ok(index.includes('https://example.com/home/blog/first'))
  ok(article.includes('<h2') && article.includes('BlogPosting'))
  ok(!article.includes('<script>alert'))
  ok(article.includes('https://example.com/home/blog/first.png'))
  ok(feed.includes('<summary>A &lt; B.</summary>'))
  ok(![index, article, feed].join('').includes('PRIVATE'))
  equal(kept.get('blog/first.png')?.type, 'image/png')
  await refresh(blog, [{
    ...post,
    doc: { ...post.doc, title: 'first: revised' },
    updated: { at: '2026-12-29T00:00:00Z' },
  }], files)
  ok((await kept.get('blog/first')!.text()).includes('first: revised'))
  ok(
    (await kept.get('blog/feed.xml')!.text()).includes(
      '2026-12-29T00:00:00.000Z',
    ),
  )
  await refresh(blog, [draft], files)
  equal([...kept.keys()].sort(), [
    'blog',
    'blog/feed.xml',
    'blog/static/keep.png',
  ])
  ok(!(await kept.get('blog/feed.xml')!.text()).includes('<entry>'))
})

test('a replay does not redraw or republish unchanged files', async () => {
  let kept = new Map<string, string>()
  let drawn = 0
  let written = 0
  let files = {
    list: () =>
      Promise.resolve([...kept].map(([path, sha]) => ({ path, sha }))),
    put: async (path: string, file: Blob) => {
      written++
      kept.set(
        path,
        path.endsWith('.png') ? 'png' : await digest(await file.text()),
      )
    },
    drop: () => {
      throw new Error('No files to drop')
    },
    png: () => {
      drawn++
      return png()
    },
  }
  await refresh(blog, [post], files)
  await refresh(blog, [post], files)
  equal([drawn, written], [1, 4])
})
