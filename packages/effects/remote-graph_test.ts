// A graph used over its store's door answers as the store's own does, and
// writes only while its run's claim stands.
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { Refused, Stale } from '@yaks/graph/errors'
import { parse } from '@yaks/query'
import { ram } from '@yaks/ram'
import { equal, ok, test } from '@yaks/testing'
import { stringify } from '@yaks/vocab/wire'
import { doors } from './door.ts'
import { effects } from './registry.ts'
import { graphDoor, Lapsed, remoteGraph } from './remote-graph.ts'
import { pooledBlog as vocab } from './testing.ts'
import { remote } from './work.ts'

let post = (eid: string, title: string) => ({
  entity: { eid },
  post: { title },
})
let titles = (rows: Bundle[]) => rows.map((b) => (b.post as Comp)?.title)

let made = async () => {
  let fx = effects(vocab, { owes: 'declared', singleOwner: true, defer: true })
  let own = graph({
    storage: ram(vocab, { number: { post: 'P' } }),
    vocab,
    plugins: [fx, {
      name: 'names',
      address: (_tx, ids) =>
        new Map(ids.filter((id) => id == 'first').map((id) => [id, 'p1'])),
    }],
  })
  let served = { ...doors(() => fx), ...graphDoor }
  let go = async (path: string, init?: RequestInit) => {
    let request = new Request(`http://store${path}`, init)
    let url = new URL(request.url)
    try {
      return url.pathname == '/query'
        ? new Response(
          stringify(await own.read(url.searchParams.get('q')! as '.post')),
        )
        : await served[url.pathname](request, own)
    } catch (e) {
      let { name, message } = e as Error
      return Response.json({ ...e as Error, error: name, message }, {
        status: e instanceof Stale ? 409 : 400,
      })
    }
  }
  await own.apply([post('p1', 'One'), post('p2', 'Two')])
  let [claim] = await remote(go).claim({ handlers: ['post_note'], owner: 'w' })
  let over = (token = claim.token) =>
    remoteGraph(go, { vocab, claim: { run: claim.run, token } })
  return { own, over }
}
let failed = (work: Promise<unknown>) => work.then(() => undefined, (e) => e)

let reads = await made()
test('a graph over the door reads, screens and names as its store does', async () => {
  let g = reads.over()
  equal(titles(await g.get(['p1'])), ['One'])
  equal(titles(await g.read('.post&.order=post.title')), ['One', 'Two'])
  let visibility = { entity: '.post.title=Two' }
  equal(titles(await g.get(['p1', 'p2'], undefined, { visibility })), ['Two'])
  equal([...await g.address(['first'])], [['first', 'p1']])
  equal(await g.get(['']), [])
  equal(titles(await g.in().get(['p1'])), ['One'])
})

let writes = await made()
test('a graph over the door writes under its claim, on conditions that cross', async () => {
  let g = writes.over()
  equal(titles(await g.apply([post('p3', 'Three')])), ['Three'])
  // Written as the store's own code writes, so a chain of them never reaches
  // the depth past which a commit owes nothing.
  let owed = await writes.own.read('.effect.target=p3' as '.post')
  ok(owed.length > 0, 'the write owes its runs')
  equal(
    owed.map((b) => Number((b.effect as Comp).generation ?? 0)).some(Boolean),
    false,
  )
  let below = { query: parse('.post.title=Three'), count: 1 }
  equal(await g.apply([post('p4', 'Four')], { below }), [])
  equal(await g.apply([post('p4', 'Four')], { when: () => false }), [])
  let asks = await failed(
    g.apply([post('p4', 'Four')], { when: (tx) => !!tx }) as Promise<unknown>,
  )
  ok(/carries no callback/.test(String(asks)), String(asks))
  equal(titles(await g.admit([post('p4', 'Four')])), ['Four'])
  let dated = { ...post('p4', 'Four'), created: { at: '2020-01-01T00:00:00Z' } }
  let untrusted = await failed(g.apply([dated]) as Promise<unknown>)
  ok(untrusted instanceof Refused, String(untrusted))
  let late = await failed(
    writes.over('lost').apply([post('p4', 'Four')]) as Promise<unknown>,
  )
  ok(late instanceof Lapsed && !(late instanceof Stale), String(late))
  equal(await writes.own.get(['p4']), [])
})
