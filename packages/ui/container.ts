/**
 * Containers keep their mount points while empty, so inserting content makes
 * them visible even on pages drawn on the server. A heading names the body.
 * An empty state provides the body while there is nothing else to show.
 *
 * @module
 */

import {
  createElement as h,
  Fragment,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from 'react'
import type { Part, Props } from './el.ts'

let CONTAINER = 'data-yak-container'
let HEADING = 'data-yak-heading'
let EMPTY = 'data-yak-empty'
let PRESENT = 'present'

let element = (node: ReactNode): node is ReactElement => isValidElement(node)

let words = (child: ReactNode): boolean =>
  Array.isArray(child)
    ? child.some(words)
    : typeof child == 'string'
    ? !!child.trim()
    : typeof child == 'number' || typeof child == 'bigint'
    ? true
    : element(child) && child.type == Fragment &&
      words((child.props as { children?: ReactNode }).children)

/** Collapse with no body. Pass `empty` for an empty-state body, or `true`
 * when a heading's actions or status should stand on their own. */
export let withContents = <P extends Part>(part: P, tag = 'div'): P =>
  Object.assign(({ empty, children, ...props }: Props) => {
    let raw = props.dangerouslySetInnerHTML as { __html?: unknown } | undefined
    let present = empty === true || words(children) ||
      !!String(raw?.__html ?? '').trim() ||
      props[CONTAINER] == PRESENT
    let attrs = { ...props, [CONTAINER]: present ? PRESENT : '' }
    if (raw || empty == null || empty === false || empty === true) {
      return h(part, { ...attrs, children })
    }
    let as = props.as
    let item = as == 'ol' || as == 'ul' ? 'li' : tag
    return h(
      part,
      attrs,
      children,
      h(item, { [EMPTY]: '' }, empty as ReactNode),
    )
  }, part)

/** This part describes the contents of its container. */
export let withHeading = <P extends Part>(part: P): P =>
  Object.assign((props: Props) => h(part, { ...props, [HEADING]: '' }), part)

type ElementOf = {
  localName: string
  children: ArrayLike<ElementOf>
  parentElement: ElementOf | null
  hasAttribute: (name: string) => boolean
  getAttribute: (name: string) => string | null
}

let ignored = (el: ElementOf) =>
  el.hasAttribute('hidden') || el.hasAttribute(HEADING) ||
  ['script', 'style', 'template'].includes(el.localName)

let body = (el: ElementOf): boolean =>
  el.getAttribute(CONTAINER) == PRESENT ||
  Array.from(el.children).some((child) =>
    !ignored(child) && !child.hasAttribute(EMPTY) &&
    (!child.hasAttribute(CONTAINER) || body(child) || fallback(child))
  )

let fallback = (el: ElementOf): boolean =>
  Array.from(el.children).some((child) =>
    !ignored(child) && child.hasAttribute(EMPTY)
  )

/** The terminal and native painters apply the same visibility as the sheet. */
export let contentsHidden = (el: ElementOf): boolean =>
  el.hasAttribute(CONTAINER)
    ? !body(el) && !fallback(el)
    : el.hasAttribute(EMPTY) && !!el.parentElement && body(el.parentElement)

/** Whether this element or an enclosing container is collapsed. */
export let withinHiddenContents = (el: ElementOf | null): boolean => {
  for (let at = el; at; at = at.parentElement) {
    if (contentsHidden(at)) return true
  }
  return false
}
