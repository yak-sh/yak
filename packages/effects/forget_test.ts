// Runs waiting on an entity leave in the commit that deletes it.
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { effects } from './registry.ts'
import { pooledBlog } from './testing.ts'

let vocab = loadVocab([...pooledBlog.docs, {
  $defs: { comment_note: { effect: true, created: ['comment'] } },
}])

for (let kind of ['ram', 'sqlite']) {
  test(`deleting a target drops its waiting runs and keeps its removal's (${kind})`, async () => {
    let sql = kind == 'sqlite' ? open(':memory:') : undefined
    let db = sql ? storage(sql, vocab) : undefined
    db?.install()
    let fx = effects(vocab, { singleOwner: true, defer: true })
    let g = graph({ storage: db ?? ram(vocab), vocab, plugins: [fx] })
    let ran = () => {}
    fx.handle({ post_note: ran, post_gone: ran, comment_note: ran })
    try {
      await g.apply([
        { entity: { eid: 'p1' }, post: {} },
        { entity: { eid: 'p2' }, post: {} },
        { entity: { eid: 'c1' }, comment: { post: 'p1' } },
      ])
      await g.apply([{ entity: { eid: 'p1' }, post: { published: true } }])
      await g.apply([{ entity: { eid: 'p1' }, $delete: true }])
      let owed = (await g.read('.effect')).map((b) => {
        let { handler, target } = b.effect as Record<string, string>
        return `${handler} ${target}`
      })
      equal(owed.sort(), ['post_gone p1', 'post_note p2'])
    } finally {
      await fx.stop()
      sql?.close()
    }
  })
}

test('a run that deletes its own target is still retried when it then fails', async () => {
  let fx = effects(vocab, {
    singleOwner: true,
    defer: true,
    backoff: () => 0,
    report: () => {},
    write: (b) => g.apply(b, { trusted: true }),
  })
  let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
  let tries = 0
  fx.handle({
    comment_note: async (e, _tx, write) => {
      if (tries++) return
      await write([{ entity: e.entity, $delete: true }])
      throw Error('after the delete')
    },
  })
  await g.apply([{ entity: { eid: 'p1' }, post: {} }])
  await g.apply([{ entity: { eid: 'c1' }, comment: { post: 'p1' } }])
  await fx.work(g)
  await fx.work(g)
  equal([tries, await g.read('.effect')], [2, []])
  await fx.stop()
})
