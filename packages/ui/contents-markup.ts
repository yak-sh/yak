/**
 * A page's contents lists filled on the server, as the browser fills them
 * (@yaks/ui/contents `fill`): each list `contents` drew to be made from the
 * headings its `from` selector names is drawn again with them, under its
 * root (the nearest `data-contents-root` around it, else the page), and each
 * heading gets an anchor of its own or one made from its words. The page
 * arrives with its contents in place, so its first paint lays its columns
 * out as its last.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { filled } from '@yaks/ui/contents-markup'
 *
 * let html = filled(
 *   '<nav class="Contents" data-contents="h2" hidden=""></nav>' +
 *     '<h2>One</h2><h2>Two</h2><h2 id="t">Three</h2>',
 * )
 * assertEquals(html.includes('hidden'), false)
 * assertEquals(html.includes('<h2 id="one">One</h2>'), true)
 * assertEquals(html.includes('href="#t"'), true)
 * ```
 *
 * @module
 */

import { markup } from '@yaks/html'
import { matches, parseDocument, select } from '@yaks/html/parse'
import { isTag, textContent } from 'domutils'
import { contents, type Entry, fresh, UNSHOWN } from './Contents.ts'
import { withinHiddenContents } from './container.ts'

type Element = ReturnType<typeof select>[number]

// Read visibility from the same tree the server already parsed for anchors.
let parsed = (el: Element): NonNullable<
  Parameters<typeof withinHiddenContents>[0]
> => ({
  localName: el.name,
  get children() {
    return el.children.filter(isTag).map(parsed)
  },
  get parentElement() {
    return el.parent && isTag(el.parent) ? parsed(el.parent) : null
  },
  hasAttribute: (name) => Object.hasOwn(el.attribs, name),
  getAttribute: (name) => el.attribs[name] ?? null,
})

// What is unshown or in an unshown thing, or a template's, which a browser
// leaves out of its page.
let UNDER = `${UNSHOWN}, :is(${UNSHOWN}, template) *`

// Whether markup holds a list to fill: a cheap look before parsing it.
let EMPTY = /data-contents="[^"]/

// The nearest root of contents around a list, else the page.
let rootOf = (nav: Element) => {
  let at = nav.parent
  while (at && !('attribs' in at && 'data-contents-root' in at.attribs)) {
    at = at.parent
  }
  return at ?? undefined
}

/** `html` with each contents list drawn to be filled drawn filled. */
export let filled = (html: string): string => {
  if (!EMPTY.test(html)) return html
  let doc = parseDocument(html, {
    withStartIndices: true,
    withEndIndices: true,
  })
  let ids = new Set(select('[id]', doc).map((el) => el.attribs.id))
  // What to write where, from `at` to `to`.
  let edits: { at: number; to: number; text: string }[] = []
  for (let nav of select('.Contents[data-contents]', doc)) {
    let from = nav.attribs['data-contents']
    if (!from) continue
    let entries: Entry[] = select(from, rootOf(nav) ?? doc)
      .filter((el) => !matches(el, UNDER) && !withinHiddenContents(parsed(el)))
      .map((el) => {
        let label = textContent(el).trim().replace(/\s+/g, ' ')
        if (!el.attribs.id) {
          el.attribs.id = fresh(label, (id) => ids.has(id))
          ids.add(el.attribs.id)
          let at = el.startIndex! + 1 + el.name.length
          edits.push({ at, to: at, text: ` id="${el.attribs.id}"` })
        }
        return { id: el.attribs.id, label, sub: el.name == 'h3' }
      })
    edits.push({
      at: nav.startIndex!,
      to: nav.endIndex! + 1,
      text: markup(contents({
        entries,
        from,
        className: nav.attribs.class?.replace(/^Contents\b\s*/, ''),
        label: nav.attribs['aria-label'],
      })),
    })
  }
  for (let e of edits.toSorted((a, b) => b.at - a.at)) {
    html = html.slice(0, e.at) + e.text + html.slice(e.to)
  }
  return html
}
