import type { Handlers } from './mod.ts'
import { remote, worker } from './work.ts'
import type { Go } from '@yaks/tools/over'
// Shared test fixtures (not part of the published package — see deno.json): a
// blog, written as a vocabulary, over @yaks/ram. Posts that get published,
// subscribers who get notified, and comments that point at a post — so a
// deleted post takes its comments with it and the cascade's casualties are
// something the tests can watch.

import { type Graph, graph, type Options } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab, type Vocab, type VocabDoc } from '@yaks/vocab'
import { effectDoc } from './pool.ts'

let doc: VocabDoc = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
    post: {
      component: true,
      type: 'object',
      kind: true,
      properties: {
        title: { type: 'string' },
        body: { type: 'string' },
        published: { type: 'boolean' },
      },
    },
    // A comment has nothing left to be about once its post is gone.
    comment: {
      component: true,
      type: 'object',
      kind: true,
      properties: {
        text: { type: 'string' },
        post: { type: 'string', ref: 'post', death: 'cascade' },
      },
    },
    subscriber: {
      component: true,
      type: 'object',
      kind: true,
      properties: { email: { type: 'string' } },
    },
    // The provenance @yaks/graph stamps, so the tests see the components a
    // batch gains on its own beside the ones it was given.
    created: {
      component: true,
      type: 'object',
      properties: {
        at: { type: 'string', format: 'date-time', stamped: true },
      },
    },
    updated: {
      component: true,
      type: 'object',
      properties: {
        at: { type: 'string', format: 'date-time', stamped: true },
      },
    },
  },
}

/** The blog vocabulary the tests write against. */
export let blog: Vocab = loadVocab([doc])

/** What the blog owes after a commit: a note for every post, and one more
 * whenever a post is published. */
export let owes: VocabDoc = {
  $defs: {
    post_note: {
      effect: true,
      created: ['post'],
      changed: ['post.published'],
      tries: 2,
    },
    post_gone: { effect: true, removed: ['post'], idempotent: false },
    post_swept: { effect: true, created: ['post'] },
  },
}

/** The blog with its effects declared, and the `effect` rows a pool of
 * workers runs them from. */
export let pooledBlog: Vocab = loadVocab([doc, effectDoc, owes])

/** The blog with its effects declared and no pool: a handled effect runs in
 * the process that committed. */
export let owingBlog: Vocab = loadVocab([doc, owes])

/** A graph over a fresh Map, with whatever plugins a test brings. A post is
 * numbered in the `P` series. */
export let blogGraph = (
  plugins: Options['plugins'] = [],
  vocab: Vocab = blog,
): Graph =>
  graph({ storage: ram(vocab, { number: { post: 'P' } }), vocab, plugins })

/** The small post vocabularies used in the introductory README examples. */
export let observerExample = loadVocab({
  $defs: {
    post: { component: true, properties: { published: { type: 'boolean' } } },
  },
})
export let announceExample = loadVocab({
  $defs: {
    post: {
      component: true,
      properties: {
        title: { type: 'string' },
        published: { type: 'boolean' },
      },
    },
    post_announce: {
      effect: true,
      created: ['post'],
      changed: ['post.published'],
      description: 'tell subscribers about a post',
    },
  },
})

/** Bells for a store built on its own, with no kernel behind it: one worker that
 * runs the effects `handlers` has, given how it reaches the store. A ring
 * settles once they have run, so the store's own wait covers it. */
export let runningBells = <K extends string>(
  names: readonly K[],
  store: () => { fetch(request: Request): Promise<Response> },
  handlers: (go: Go, name: string) => Handlers,
): Record<K, { fetch(request: Request): Promise<Response> }> => {
  let bell = {
    fetch: async (request: Request) => {
      let { name } = await request.json() as { name: string }
      let go = (path: string, init: RequestInit = {}) =>
        store().fetch(
          new Request(new URL(path, 'http://store'), {
            ...init,
            headers: {
              ...init.headers as Record<string, string>,
              'x-yak-kernel': '1',
              'x-store': name,
            },
          }),
        )
      await worker(
        remote(go, { query: '/query?trusted=1' }),
        handlers(go, name),
      )
        .work()
      return new Response(null, { status: 202 })
    },
  }
  return Object.fromEntries(
    names.map((name) => [name, bell]),
  ) as unknown as Record<K, { fetch(request: Request): Promise<Response> }>
}

/** {@link runningBells} whose worker takes the runs of `effects` and does
 * nothing for them. */
export let takingBells = <K extends string>(
  names: readonly K[],
  store: () => { fetch(request: Request): Promise<Response> },
  effects: string[],
  took: (effect: string) => void = () => {},
): Record<K, { fetch(request: Request): Promise<Response> }> =>
  runningBells(
    names,
    store,
    () => Object.fromEntries(effects.map((e) => [e, () => took(e)])),
  )
