/// <reference lib="deno.ns" />
// The promises the registry makes: a birth fires once, a change fires only for
// the properties that moved, a death fires for the component and for every
// casualty it took with it, a failing handler is reported and its neighbours
// still run, a write-back lands, and a refused batch fires nothing.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertThrows } from '@std/assert'
import type { Bundle, Storage } from '@yaks/graph'
import { after, isPromise } from '@yaks/fp'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { effects, type Job } from './registry.ts'
import { effectDoc } from './pool.ts'
import type { Event } from './trace.ts'
import { blog, blogGraph, owingBlog } from './testing.ts'

let sync = <T>(out: T | Promise<T>): T => {
  assert(!isPromise(out), 'apply() went async over a Map')
  return out as T
}

// A registry, a graph with it registered, and the log the handlers write to.
let fixture = () => {
  let seen: string[] = []
  let oops: Job[] = []
  let fx = effects(blog, { report: (_e, job) => oops.push(job) })
  let g = blogGraph([fx])
  let apply = (bundles: Bundle[]) => sync(g.apply(bundles))
  return { fx, g, seen, oops, apply }
}

let post = (eid: string, comp: Record<string, unknown> = { title: 'One' }) => ({
  entity: { eid },
  post: comp,
})

test('a handler registered after an unobserved write sees changes and removal', () => {
  let fx = effects(owingBlog, { owes: 'declared' })
  let g = blogGraph([fx], owingBlog)
  let seen: string[] = []
  sync(g.apply([post('p')]))
  let note = (e: Event) => seen.push(e.kind)
  fx.handle({ post_note: note, post_gone: note })
  sync(g.apply([post('p', { published: true })]))
  sync(g.apply([{ entity: { eid: 'p' }, post: null }]))
  assertEquals(seen, ['changed', 'removed'])
})

// The reading every batch carries for its effects asks nothing of the write,
// so a write of what is stored is still no write (@yaks/graph unchanged.ts).
test('a write of what is stored stamps nothing where effects run', () => {
  let { fx, g, seen } = fixture()
  fx.changed('post', (e) => seen.push(`changed ${e.entity.eid}`))
  let at = (now: string) => sync(g.apply([post('p1')], { now }))
  at('2026-01-01T00:00:00.000Z')
  let [again] = at('2026-01-02T00:00:00.000Z')
  let [row] = sync(g.get(['p1']))
  assertEquals([again.updated, row.updated, seen], [undefined, undefined, []])
})

test('a created handler fires once per new component', () => {
  let { fx, seen, apply } = fixture()
  fx.created(
    'post',
    (e) => seen.push(`created ${e.entity.eid} ${e.comp?.title}`),
  )
  apply([post('p1')])
  assertEquals(seen, ['created p1 One'])
  // a patch to the same component is not a second birth
  apply([post('p1', { title: 'Two' })])
  assertEquals(seen.length, 1)
})

test('a birth patched again in the same batch is one birth', () => {
  let { fx, seen, apply } = fixture()
  fx.created('post', (e) => seen.push(`created ${e.entity.eid}`))
  fx.changed('post', (e) => seen.push(`changed ${e.entity.eid}`))
  apply([post('p1'), post('p1', { published: true })])
  assertEquals(seen, ['created p1', 'changed p1'])
})

test('a created handler sees the num storage minted', () => {
  let { fx, seen, apply } = fixture()
  fx.created('post', (e) => seen.push(String(e.entity.num)))
  apply([post('p1')])
  assertEquals(seen, ['1'])
})

test('changed fires only for the properties that moved', () => {
  let { fx, seen, apply } = fixture()
  fx.changed('post', 'published', (e) => seen.push(`published ${e.entity.eid}`))
  fx.changed('post', 'title', () => seen.push('retitled'))
  apply([post('p1')])
  assertEquals(seen, [], 'a birth is not a change')
  apply([post('p1', { published: true })])
  assertEquals(seen, ['published p1'])
  apply([post('p1', { title: 'Two' })])
  assertEquals(seen, ['published p1', 'retitled'])
})

test('a property-less changed handler fires for any patch', () => {
  let { fx, seen, apply } = fixture()
  fx.changed('post', (e) => seen.push(Object.keys(e.comp ?? {}).join(',')))
  apply([post('p1')])
  apply([post('p1', { title: 'Two', published: true })])
  assertEquals(seen, ['title,published'])
})

test('a changed event carries only the patch, not the whole row', () => {
  let { fx, seen, apply } = fixture()
  fx.changed('post', (e) => seen.push(JSON.stringify(e.comp)))
  apply([post('p1', { title: 'One', body: 'text' })])
  apply([post('p1', { published: true })])
  assertEquals(seen, ['{"published":true}'])
})

test('removed fires when a component is dropped', () => {
  let { fx, seen, apply } = fixture()
  fx.removed('post', (e) => seen.push(`gone ${e.entity.eid}`))
  apply([post('p1')])
  apply([{ entity: { eid: 'p1' }, post: null }])
  assertEquals(seen, ['gone p1'])
  // and not again: there is nothing left to drop
  apply([{ entity: { eid: 'p1' }, post: null }])
  assertEquals(seen.length, 1)
})

test('removed fires for every component a dead entity carried', () => {
  let { fx, seen, apply } = fixture()
  fx.removed('post', () => seen.push('post'))
  fx.removed('created', () => seen.push('created'))
  apply([post('p1')])
  apply([{ entity: { eid: 'p1' }, $delete: true }])
  assertEquals(seen.sort(), ['created', 'post'])
})

let cascade = (() => {
  let { fx, seen, apply } = fixture()
  fx.removed('comment', (e) => seen.push(e.entity.eid))
  apply([
    post('p1'),
    { entity: { eid: 'c1' }, comment: { text: 'nice', post: 'p1' } },
    { entity: { eid: 'c2' }, comment: { text: 'also', post: 'p1' } },
  ])
  return { seen, apply }
})()

test('removed fires for an entity whose last sustaining reference goes', () => {
  let words = loadVocab([{
    $defs: {
      home: { component: true, properties: { street: { type: 'string' } } },
      person: {
        component: true,
        properties: {
          home: {
            type: 'string',
            ref: 'entity',
            death: 'detach',
            sustains: true,
          },
        },
      },
    },
  }])
  let seen: Event[] = []
  let fx = effects(words)
  fx.removed('home', (e) => seen.push(e))
  let g = graph({ vocab: words, storage: ram(words), plugins: [fx] })
  sync(g.apply([
    { entity: { eid: 'elm' }, home: { street: 'Elm' } },
    { entity: { eid: 'ann' }, person: { home: 'elm' } },
  ]))
  sync(g.apply([{ entity: { eid: 'ann' }, person: { home: null } }]))
  assertEquals(seen.map((e) => e.before?.home), [{ street: 'Elm' }])
})

test('removed fires for every casualty of a cascade', () => {
  let { seen, apply } = cascade
  assertEquals(seen, [])
  apply([{ entity: { eid: 'p1' }, $delete: true }])
  assertEquals(seen.sort(), ['c1', 'c2'])
})

test('a throwing handler is reported and the others still run', () => {
  let { fx, seen, oops, apply } = fixture()
  fx.created('post', () => {
    throw new Error('boom')
  })
  fx.created('post', () => seen.push('second'))
  apply([post('p1')])
  assertEquals(seen, ['second'])
  assertEquals(oops.map((o) => o.handler), ['post.created'])
})

test('a rejecting handler is reported, and the batch still returns', async () => {
  let { fx, seen, oops, g } = fixture()
  fx.created('post', () => Promise.reject(new Error('boom')))
  fx.created('post', () => seen.push('second'))
  let out = await g.apply([post('p1')])
  assertEquals(out.filter((b) => b.post).length, 1)
  assertEquals(seen, ['second'])
  assertEquals(oops.map((o) => o.handler), ['post.created'])
})

test("a handler's write-back commits and is visible", () => {
  let fx = effects(blog, { write: (b) => g.apply(b) })
  let g = blogGraph([fx])
  let apply = (b: Bundle[]) => sync(g.apply(b))
  fx.changed(
    'post',
    'published',
    (e, _tx, write) =>
      write([{ entity: { eid: 's1' }, subscriber: { email: e.entity.eid } }]),
  )
  apply([post('p1')])
  apply([post('p1', { published: true })])
  let [sub] = g.read('.subscriber') as Bundle[]
  assertEquals((sub.subscriber as Record<string, unknown>).email, 'p1')
})

test('a handler may write back through the graph itself', () => {
  let { fx, g, apply } = fixture()
  fx.created('post', (e) =>
    sync(g.apply([{
      entity: { eid: 's1' },
      subscriber: { email: `${e.entity.eid}@blog` },
    }])))
  apply([post('p1')])
  assertEquals((g.read('.subscriber') as Bundle[]).length, 1)
})

test('nothing fires when the batch is refused', () => {
  let { fx, seen, oops, apply } = fixture()
  fx.created('post', () => seen.push('fired'))
  fx.removed('post', () => seen.push('fired'))
  assertThrows(() => apply([{ entity: { eid: 'p1' }, post: { nope: 1 } }]))
  assertEquals(seen, [])
  assertEquals(oops, [])
})

test('nothing fires when a hook refuses inside the transaction', () => {
  let seen: string[] = []
  let fx = effects(blog)
  let doorman = {
    name: 'doorman',
    hooks: {
      commit: (): never => {
        throw new Error('refused at commit')
      },
    },
  }
  let g = blogGraph([fx, doorman])
  fx.created('post', () => seen.push('fired'))
  assertThrows(() => sync(g.apply([post('p1')])))
  assertEquals(seen, [])
})

test('the batch a caller gets back carries no pipeline keys', () => {
  let { fx, apply } = fixture()
  fx.created('post', () => {})
  let out = apply([post('p1')])
  for (let b of out) {
    assertEquals(Object.keys(b).filter((k) => k.startsWith('$')), [])
  }
})

test('an unwatched batch costs nothing and still returns its bundles', () => {
  let { apply } = fixture()
  let out = apply([post('p1')])
  assertEquals(out.filter((b) => b.post).length, 1)
})

test('slots list what a graph will do about a write', () => {
  let { fx } = fixture()
  let noop = (_e: Event) => {}
  fx.created('post', noop).changed('post', 'published', noop)
    .changed('post', noop).removed('post', noop).created('post', noop)
  assertEquals(fx.slots().map((s) => s.id), [
    'post.created',
    'post.changed.published',
    'post.changed',
    'post.removed',
    'post.created#2',
  ])
})

test('an async handler makes that one apply a promise', async () => {
  let { fx, seen, g } = fixture()
  fx.created('post', () => Promise.resolve().then(() => seen.push('late')))
  let out = g.apply([post('p1')])
  assert(isPromise(out), 'an async effect should defer the answer')
  await out
  assertEquals(seen, ['late'])
})

// A pattern registration: any query over what the batch committed, with
// nothing derived into the graph to trigger it.

// A registry whose pattern logs what `said` says of each firing, with `seed`
// written at load: a case times only the write it is about.
let patterned = (
  pattern: string,
  said: (e: Event) => string,
  ...seed: Bundle[][]
) => {
  let f = fixture()
  f.fx.on(pattern, (e) => f.seen.push(said(e)))
  for (let batch of seed) f.apply(batch)
  return f
}
let subject = (e: Event) => e.entity.eid
let lonely = '.post, !comments'
let remark = { entity: { eid: 'c1' }, comment: { text: 'hi', post: 'p1' } }

let born = patterned(lonely, subject)
test('a pattern fires where this batch made it hold', () => {
  born.apply([post('p1')])
  assertEquals(born.seen, ['p1'])
})

let other = patterned(lonely, subject, [post('p1')])
test('a pattern fires only for what this batch is about', () => {
  // p1 still has no comments, but this batch is not about p1.
  other.apply([post('p2')])
  assertEquals(other.seen, ['p1', 'p2'])
})

let answered = patterned(
  lonely,
  subject,
  [post('p1')],
  [post('p2')],
  [remark],
)
test('a pattern that stopped holding fires no more', () => {
  // p1 has a comment now, so it is not what the pattern is about any more
  answered.apply([post('p1', { title: 'Again' })])
  assertEquals(answered.seen, ['p1', 'p2'])
})

test('a pattern is a query, not a property subscription', () => {
  let { fx, seen, apply } = fixture()
  fx.on('.post.title=Ready', (e) => seen.push(e.entity.eid))
  apply([post('p1', { title: 'Draft' })])
  assertEquals(seen, [])
  apply([post('p1', { title: 'Ready' })])
  assertEquals(seen, ['p1'])
})

test('a removal is the same registration said in the grammar', () => {
  let { fx, seen, apply } = fixture()
  fx.on('-post', (e) => seen.push(`gone ${e.entity.eid}`))
  apply([post('p1')])
  assertEquals(seen, [])
  apply([{ entity: { eid: 'p1' }, post: null }])
  assertEquals(seen, ['gone p1'])
  // `-post` alone is what an event already says, so it is the slot
  // `fx.removed('post')` always made: one name, one kind, one line of docs —
  // and a store that answers no bindings is never asked anything.
  assertEquals(fx.slots().map((s) => s.id), ['post.removed'])
  assertEquals(fx.docs().map((d) => d.hooks), [['removed']])
})

test('a pattern names its component, and lists beside the rest', () => {
  let { fx } = fixture()
  fx.on('.post, !comments', () => {})
  fx.created('post', () => {})
  assertEquals(fx.slots().map((s) => s.id), ['post.matched', 'post.created'])
  assertEquals(fx.docs().map((d) => d.hooks), [['matched'], ['created']])
})

test('a word this vocabulary has no entry for says nothing, or nothing at all', () => {
  let { fx, seen, apply } = fixture()
  // Nothing here can wear `archived`, so requiring its absence is no
  // constraint — one sentence, right in a graph that has the word and in one
  // that does not.
  fx.on('.post, !archived', (e) => seen.push(`open ${e.entity.eid}`))
  // Requiring its presence can never hold: registered, listed, never woken.
  fx.on('.post, .archived', (e) => seen.push(`gone ${e.entity.eid}`))
  apply([post('p1')])
  assertEquals(seen, ['open p1'])
  assertEquals(fx.slots().length, 2)
})

let pair = '$p .post; .comment, comment.post=$p'
let bound = (e: Event) => String(e.vars?.p)
let half = patterned(pair, bound)
test('a pattern over two entities waits while one holds', () => {
  half.apply([post('p1')])
  assertEquals(half.seen, [])
})

let both = patterned(pair, bound, [post('p1')])
test('a pattern over two entities fires once both hold', () => {
  both.apply([{ entity: { eid: 'c1' }, comment: { post: 'p1' } }])
  assertEquals(both.seen, ['p1'])
})

test('a collected pattern carries its members', () => {
  let { fx, seen, apply } = fixture()
  fx.on('$p .post; [$c .comment, comment.post=$p]', (e) => {
    let members = e.binding?.collections?.[0].members ?? []
    seen.push(members.map((m) => m.vars.c).join())
  })
  apply([post('p1'), { entity: { eid: 'c1' }, comment: { post: 'p1' } }])
  assertEquals(seen, ['c1'])
})

test('a pattern over two entities needs a storage that answers bindings', () => {
  let r = ram(blog)
  let mute: Storage = {
    ...r,
    tx: (body) => r.tx((tx) => body({ ...tx, bindings: undefined })),
  }
  let oops: Job[] = []
  let fx = effects(blog, { report: (_e, job) => oops.push(job) })
  let g = graph({ storage: mute, vocab: blog, plugins: [fx] })
  fx.on('$p .post; .comment, comment.post=$p', () => {})
  // The batch committed; a question this storage cannot answer is telemetry.
  sync(g.apply([post('p1')]))
  assertEquals(oops.map((j) => j.handler), ['post.matched'])
  assertEquals(oops.map((j) => j.event?.entity.eid), [undefined])
})

// A registry over the blog with its effects declared and no pool to write
// them down in.
let owing = () => {
  let seen: string[] = []
  let fx = effects(owingBlog)
  let g = blogGraph([fx], owingBlog)
  let apply = (bundles: Bundle[]) => sync(g.apply(bundles))
  let note = (e: Event) => void seen.push(`${e.kind} ${e.entity.eid}`)
  return { fx, seen, apply, note }
}

test('a declared effect runs where it is handled, on each trigger it declares', () => {
  let { fx, seen, apply, note } = owing()
  fx.handle({ post_note: note, post_gone: note })
  apply([post('p1')])
  apply([post('p1', { title: 'Two' })])
  apply([post('p1', { published: true })])
  apply([{ entity: { eid: 'p1' }, post: null }])
  assertEquals(seen, ['created p1', 'changed p1', 'removed p1'])
})

// A graph whose vocabulary declares `$defs` beside the blog and its pool.
let declaring = ($defs: VocabDoc['$defs']) => {
  let vocab = loadVocab([...blog.docs, effectDoc, { $defs }])
  let fx = effects(vocab)
  fx.handle(Object.fromEntries(
    Object.entries($defs ?? {}).filter(([, d]) => d.effect)
      .map(([name]) => [name, () => {}]),
  ))
  return blogGraph([fx], vocab)
}

test('matching a create batch visits its bundles linearly', () => {
  let vocab = loadVocab([...blog.docs, effectDoc, {
    $defs: { noticed: { effect: true, created: ['post'] } },
  }])
  let fx = effects(vocab)
  fx.handle({ noticed: () => {} })
  let commit = fx.hooks!.commit!
  let visits = 0
  let size = 0
  fx.hooks!.commit = (bundles, ...args) => {
    size = bundles.length
    let reads = 0
    // Count input visits through the hook interface, regardless of which
    // array operations matching uses.
    let counted = new Proxy(bundles, {
      get: (target, key, receiver) => {
        if (typeof key == 'string' && /^\d+$/.test(key)) reads++
        return Reflect.get(target, key, receiver)
      },
    })
    return after(commit(counted, ...args), (out) => {
      visits = reads
      return out
    })
  }
  let g = blogGraph([fx], vocab)
  let n = 64
  sync(g.apply(Array.from({ length: n }, (_, i) => post(`p${i}`))))
  assertEquals(sync(g.read('.effect')).length, n)
  assert(visits <= 8 * size, `${visits} visits for ${size} bundles`)
})

let watching = {
  watch: { effect: true, created: ['created'], active: '.subscriber' },
}
let idle = declaring(watching)
test('a declared effect is owed nothing while its active query matches none', async () => {
  await idle.apply([post('p1')])
  assertEquals((await idle.read('.effect')).length, 0)
})

let active = declaring(watching)
await active.apply([post('p1')])
test('a declared effect is owed once its active query matches', async () => {
  await active.apply([{
    entity: { eid: 's1' },
    subscriber: { email: 'one@example.com' },
  }])
  assertEquals((await active.read('.effect')).length, 1)
})

// The commit has already owed a run; only writes to that run are measured.
let bookkeeping = declaring({
  done: { component: true, type: 'object' },
  noticed: {
    effect: true,
    created: ['done'],
    changed: ['updated'],
    removed: ['done'],
  },
})
await bookkeeping.apply([{ ...post('p1'), done: {} }])
let [owed] = await bookkeeping.read('.effect')

test('a write to an effect row owes no run, whatever it moves', async () => {
  let g = bookkeeping
  let row = owed
  await g.apply([{ entity: row.entity, effect: { state: 'done' }, done: {} }], {
    trusted: true,
  })
  await g.apply([{ entity: row.entity, $delete: true }], { trusted: true })
  assertEquals(await g.read('.effect'), [])
})

test('a declared effect nobody handles runs nothing', () => {
  let { fx, seen, apply } = owing()
  fx.created('post', (e) => seen.push(`saw ${e.entity.eid}`))
  apply([post('p1')])
  assertEquals(seen, ['saw p1'])
})

test('handling a name nothing declares is an error', () => {
  let { fx } = owing()
  assertThrows(() => fx.handle({ post_nte: () => {} }), Error, 'post_nte')
})
