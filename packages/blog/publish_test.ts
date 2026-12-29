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
  equal([...kept.keys()], ['blog/static/keep.png'])
  await refresh(blog, [post], files)
  ok(kept.has('blog') && kept.has('blog/feed.xml'))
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

test('a card that cannot be drawn holds back no post, and the next run draws it', async () => {
  let kept = new Map<string, string>()
  let broke = false
  let files = {
    list: () =>
      Promise.resolve([...kept].map(([path, sha]) => ({ path, sha }))),
    put: async (path: string, file: Blob) => {
      kept.set(
        path,
        path.endsWith('.png') ? 'png' : await digest(await file.text()),
      )
    },
    drop: (path: string) => Promise.resolve(kept.delete(path)),
    png: () => broke ? Promise.reject(new Error('No budget')) : png(),
  }
  let failed = (row: Row) =>
    refresh(blog, [row], files).then(() => null, (e) => e.message)
  equal(await failed(post), null)
  let before = kept.get('blog/first')
  let edited = { ...post, doc: { ...post.doc, title: 'Edited' } }
  broke = true
  equal(await failed(edited), 'No budget')
  ok(kept.get('blog/first') != before)
  equal([...kept.keys()].sort(), ['blog', 'blog/feed.xml', 'blog/first'])
  broke = false
  equal(await failed(edited), null)
  ok(kept.has('blog/first.png'))
})

test('a posted row that is incomplete or at a taken address holds back no other post', async () => {
  let kept = new Map<string, Blob>()
  let files = {
    list: () => Promise.resolve([...kept.keys()].map((path) => ({ path }))),
    put: (path: string, file: Blob) => Promise.resolve(kept.set(path, file)),
    drop: (path: string) => Promise.resolve(kept.delete(path)),
    png,
  }
  let second: Row = {
    ...post,
    doc: { title: 'Second', body: 'Later.' },
    post: { ...post.post, slug: 'second' },
  }
  let taken: Row = {
    ...post,
    doc: { title: 'TAKEN', body: 'Same address.' },
    posted: { at: '2026-12-29T20:00:00Z' },
  }
  let pages = ['blog', 'blog/feed.xml', 'blog/first', 'blog/first.png']
  await refresh(blog, [{ ...second, doc: undefined }, taken, post], files)
  equal([...kept.keys()].sort(), pages)
  ok(!(await kept.get('blog/first')!.text()).includes('TAKEN'))
  await refresh(blog, [second, post], files)
  ok(kept.has('blog/second') && kept.has('blog/second.png'))
})

test('an uploaded picture is public only while its post is', async () => {
  let sha = 'a'.repeat(64)
  let kept = new Map<string, { sha: string; text: string }>()
  let files = {
    list: () =>
      Promise.resolve([...kept].map(([path, f]) => ({ path, sha: f.sha }))),
    put: async (path: string, file: Blob) => {
      kept.set(path, {
        sha: path.endsWith('.jpg') ? sha : await digest(await file.text()),
        text: await file.text(),
      })
    },
    drop: (path: string) => Promise.resolve(kept.delete(path)),
    png,
    picture: () => Promise.resolve(new Blob(['redrawn'])),
  }
  let row = { ...post, post: { ...post.post, image: `./api/blob/${sha}` } }
  await refresh(blog, [{ ...row, posted: undefined }], files)
  equal([...kept.keys()], [])
  await refresh(blog, [row], files)
  equal(kept.get('blog/first.jpg')?.text, 'redrawn')
  for (let page of ['blog', 'blog/first']) {
    let { text } = kept.get(page)!
    ok(text.includes('https://example.com/home/blog/first.jpg'))
    ok(!text.includes('api/blob'))
  }
  await refresh(blog, [post], files)
  ok(!kept.has('blog/first.jpg'))
  await refresh(blog, [row], files)
  await refresh(blog, [], files)
  equal([...kept.keys()], [])
})
