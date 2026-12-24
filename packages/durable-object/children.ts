// Child stacks as Durable Objects: one object per child, named by the child's
// name, in the namespace its kind stands in.
import type { Children } from '@yaks/host/children'
import { type Namespace, stubOf } from './door.ts'
import { KIND } from './kind.ts'

/** Where the children of one kind stand. */
export type Standing = {
  /** the namespace whose objects are the children */
  binding: Namespace
  /** the location hint a new object is created with, such as `'enam'` */
  at?: string
  /** the object a child stands in, by the child's name, where the two names
   * differ: an object never moves, so a child that moved has a new object */
  objects?: Readonly<Record<string, string>>
}

/** Where a stack's children stand: every kind in one namespace, but for the
 * `kinds` that stand in another, as one whose objects are of a class of their
 * own does. */
export type Placing = Standing & {
  kinds?: Readonly<Record<string, Standing>>
}

/** The object a child of this name stands in.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let objects = { home: 'home/ord' }
 * equal(objectOf('home', objects), 'home/ord')
 * equal(objectOf('ada', objects), 'ada')
 * ```
 */
export let objectOf = (
  name: string,
  objects: Standing['objects'] = {},
): string => Object.hasOwn(objects, name) ? objects[name] : name

// A request that says the kind of child it opens. One that arrived from
// elsewhere has headers nobody may set, so it is copied.
let opening = (request: Request, kind: string): Request => {
  if (request.headers.get(KIND) == kind) return request
  let told = new Request(request)
  told.headers.set(KIND, kind)
  return told
}

/**
 * The children where `options` place them, each told its kind on every request
 * (./kind.ts). A stub is bound to the request that took it,
 * so each fetch takes its own and a door may be kept. The options are read at
 * each fetch.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let got: unknown[] = []
 * let binding = {
 *   idFromName: (name: string) => name,
 *   get: (...args: unknown[]) => {
 *     got.push(args)
 *     return {
 *       fetch: (r: Request) =>
 *         Promise.resolve(new Response(r.headers.get('x-yak-kind'))),
 *     }
 *   },
 * }
 * let kids = children({ binding, at: 'enam', objects: { home: 'home/ord' } })
 * let home = kids.child('directory', 'home')
 * equal(got, [])
 * equal(await (await home.fetch(new Request('http://store/'))).text(), 'directory')
 * equal(got, [['home/ord', { locationHint: 'enam' }]])
 *
 * let kinds = { space: { binding: { ...binding, idFromName: (n: string) => `space:${n}` } } }
 * await children({ binding, at: 'enam', kinds }).child('space', 'ada')
 *   .fetch(new Request('http://store/'))
 * equal(got[1], ['space:ada'])
 * ```
 */
export let children = (options: Placing): Children => ({
  child: (kind, name) => ({
    fetch: (request, init) => {
      let kinds = options.kinds ?? {}
      let { binding, objects, at } = Object.hasOwn(kinds, kind)
        ? kinds[kind]
        : options
      return stubOf(binding, objectOf(name, objects), at)
        .fetch(opening(request, kind), init)
    },
  }),
})
