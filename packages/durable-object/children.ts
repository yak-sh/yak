// Child stacks as Durable Objects: one object per child, named by the child's
// name, over one namespace binding.
import type { Children } from '@yaks/host/children'
import { type Namespace, stubOf } from './door.ts'

/** Where a stack's children stand. */
export type Placing = {
  /** the namespace whose objects are the children */
  binding: Namespace
  /** the location hint a new object is created with, such as `'enam'` */
  at?: string
  /** the object a child stands in, by the child's name, where the two names
   * differ: an object never moves, so a child that moved has a new object */
  objects?: Readonly<Record<string, string>>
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
  objects: Placing['objects'] = {},
): string => Object.hasOwn(objects, name) ? objects[name] : name

/**
 * The children in one namespace. A stub is bound to the request that took it,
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
 *     return { fetch: () => Promise.resolve(new Response('hello')) }
 *   },
 * }
 * let kids = children({ binding, at: 'enam', objects: { home: 'home/ord' } })
 * let home = kids.child('directory', 'home')
 * equal(got, [])
 * equal(await (await home.fetch(new Request('http://store/'))).text(), 'hello')
 * equal(got, [['home/ord', { locationHint: 'enam' }]])
 * ```
 */
export let children = (options: Placing): Children => ({
  child: (_kind, name) => ({
    fetch: (request, init) =>
      stubOf(options.binding, objectOf(name, options.objects), options.at)
        .fetch(request, init),
  }),
})
