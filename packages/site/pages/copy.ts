// The site's words: every snippet its pages show is a key in a copy
// (@yaks/copy) its host hands in, the home app's copy.json on yaks.app, and
// the element showing it names that key. A page is drawn with the copy's words
// in it, and a served page is filled again from the copy as released
// (@yaks/platform/page-copy), so a word changed on the page needs no commit and
// no deploy.
import { type Copy, fill, items, names, read } from '@yaks/copy'
import { type CopyJSON, copyJSON } from '@yaks/platform/page-copy'
import { cloneElement, type ReactElement } from 'react'

// The copy a page is being drawn from, and whether it is drawing its outline;
// undefined outside a draw: a word read as a module loads would be in both.
let drawing: { copy: Copy; outline: boolean } | undefined

/** What `draw` draws with the words of `copy`, or its `outline`: each
 * snippet's key where its words go, and every slot's element. `draw` finishes
 * before this returns. */
export let worded = <T>(
  copy: Copy,
  draw: () => T,
  { outline = false }: { outline?: boolean } = {},
): T => {
  let before = drawing
  drawing = { copy, outline }
  try {
    return draw()
  } finally {
    drawing = before
  }
}

let at = (key: string) => {
  if (!drawing) throw new Error(`${key} is read outside a draw`)
  return drawing
}

/** The copy the page being drawn is drawn from, read for `key`. */
export let held = (key: string): Copy => at(key).copy

// A page naming a key the copy lacks is a page no one wrote the words of.
let snippet = (key: string): string => {
  let { copy, outline } = at(key)
  let value = read(copy, key)
  if (value == null) throw new Error(`the site's copy has no ${key}`)
  return outline ? key : value
}

/** The snippet at `key` as text, for an attribute, a title or structured
 * data, each slot the words given for it. */
export let said = (key: string, slots: Record<string, string> = {}): string =>
  fill(snippet(key), slots).join('')

/** A JSON-LD text field that reads its copy again when served. */
export let field = (
  key: string,
  slots: Record<string, CopyJSON> = {},
): { $copy: string; fallback: string; slots: Record<string, CopyJSON> } => ({
  $copy: key,
  fallback: snippet(key),
  slots,
})

/** A JSON-LD template of `field`s, filled. */
export let json = (template: CopyJSON): string => {
  let { copy, outline } = at('structured data')
  return copyJSON(outline ? {} : copy, template)
}

/** The props of an element showing a snippet (`text`). */
export type Shown = {
  'data-copy': string
  children: (ReactElement | string)[]
}

/** A page's own words over the home page's (`voiced`). */
export type Voiced = {
  key: (key: string) => string
  text: (key: string, slots?: Slots) => Shown
  attr: <Name extends string>(name: Name, key: string) => Record<Name, string>
}

/** The element filling each slot of a snippet, by the slot's name. */
export type Slots = Record<string, ReactElement>

/**
 * The props of an element showing the snippet at `key`: its name, and its
 * children the snippet's text with each slot's element in its place, marked
 * as filling it.
 *
 * ```tsx
 * import type { Copy } from '@yaks/copy'
 * let limits = (copy: Copy) =>
 *   worded(copy, () => (
 *     <p {...text('home.cost.limits', {
 *       plans: <a href='/pricing' {...text('home.cost.plans')} />,
 *     })} />
 *   ))
 * ```
 */
export let text = (key: string, slots: Slots = {}): Shown => {
  let marked = Object.fromEntries(
    Object.entries(slots).map((
      [name, el],
    ) => [
      name,
      cloneElement(el as ReactElement<Record<string, unknown>>, {
        [names.slot]: name,
      }),
    ]),
  )
  let says = snippet(key)
  return {
    [names.text]: key,
    children: at(key).outline ? Object.values(marked) : fill(says, marked),
  }
}

/**
 * The props of an element showing the list at `key`: its name, and an item
 * for each of the list's snippets, drawn by `item` with the snippet's text.
 * Each item is drawn alike, so one added on the page is drawn as the rest.
 *
 * ```tsx
 * import type { Copy } from '@yaks/copy'
 * let always = (copy: Copy) =>
 *   worded(copy, () => (
 *     <ul
 *       {...list('pricing.always.items', (says) => (
 *         <li className='Plan_Item'>{says}</li>
 *       ))}
 *     />
 *   ))
 * ```
 */
export let list = (
  key: string,
  item: (says: string) => ReactElement,
): { 'data-copy-list': string; children: ReactElement[] } => {
  let { copy, outline } = at(key)
  let all = items(copy, key)
  if (!all) throw new Error(`the site's copy has no list ${key}`)
  return {
    [names.list]: key,
    children: (outline ? [key] : all).map((value) =>
      item(fill(value).join(''))
    ),
  }
}

/** The props of an element whose attribute `name` is the snippet at `key`. */
export let attr = <Name extends string>(name: Name, key: string) =>
  ({
    [name]: said(key),
    [names.attr(name)]: key,
  }) as Record<Name, string>

/**
 * The words of a page drawn from the home page's parts, which name the home
 * page's keys: each snippet under `home.` is the page's own, the same key
 * under `page`, where the page has words there, and the home page's where it
 * has none. The element names the key it shows, so editing it on the page
 * edits that one.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let copy = { home: { work: { title: 'Work' } }, build: { hello: { title: 'Say it' } } }
 * let { key } = voiced('build')
 * worded(copy, () => {
 *   assertEquals(key('home.hello.title'), 'build.hello.title')
 *   assertEquals(key('home.work.title'), 'home.work.title')
 * })
 * ```
 */
export let voiced = (page: string): Voiced => {
  let own = (key: string) => {
    let rest = key.startsWith('home.') ? key.slice('home.'.length) : null
    return rest != null && read(held(key), `${page}.${rest}`) != null
      ? `${page}.${rest}`
      : key
  }
  return {
    key: own,
    text: (key: string, slots?: Slots) => text(own(key), slots),
    attr: <Name extends string>(name: Name, key: string) =>
      attr(name, own(key)),
  }
}
