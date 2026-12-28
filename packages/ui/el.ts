/**
 * The two builders every UI component is made from. They speak the
 * `Block_Element-modifier` class names a stylesheet and a terminal sheet both
 * read: `el('span', 'Dot')` is a component rendering `<span class="Dot">`, and
 * its `mod` prop adds variants, `<Dot mod='ring' />` rendering
 * `<span class="Dot Dot-ring">`. `block()` hangs a block's elements on it.
 *
 * A part is paint. Everything a caller passes besides `mod`, `className` (or
 * `class`), `elRef`, `href` and `as` (a style, a handler, `draggable`, `type`) lands on the
 * element as given; what a click on it means is the caller's business. `as`
 * names the element where the page's outline wants another than the part's
 * own: a card's title as an `h3` under the page's `h2`, a card as an `li` of
 * a list.
 *
 * A part can be another part too, drawn as it and wearing both classes. `as`
 * given a part draws this one as it, in this one's element:
 * `<TabSet.Panel as={Card}>` renders `<section class="Card Tabs_Panel">`, a
 * panel that is a card. A part made of one (`el(Button, 'Copy_Go')`, or a
 * block's element given a part) always is it, in that part's element. Its
 * variants are its own; the part it is drawn as is plain.
 *
 * Links nest the way HTML allows. A part given an `href` renders as an `<a>`
 * and becomes the link around its children ({@link Surround}). Inside it, a
 * part naming the same href is not a second link, and one naming another
 * keeps its tag and says `role="link"` and `data-href`: nested `<a>` is
 * invalid HTML, so following it is left to the application, which listens
 * for `[data-href]` once for the whole document. A link to another site opens
 * in a new tab (@yaks/markdown/away), by the page's `Site` where one is given,
 * unless the caller names its own target.
 *
 * An address may be a value someone stored, so each is checked here, where
 * every part is made: an `href` that is no address (`safeHref`) is no link,
 * and the part is drawn as its words; a `src`, `action` or `formAction` that
 * is none is left out, and so is a handler given as words ({@link checked}).
 *
 * @module
 */

import {
  type Context,
  createContext,
  createElement as h,
  type FunctionComponent,
  type ReactElement,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react'
import { away, safeHref, safeSrc } from '@yaks/markdown/away'
import { Site } from '@yaks/markdown/site'
import {
  openOverlay,
  type OverlayOptions,
  overlays,
  requestCancel,
} from './overlays.ts'

type Mod = string | false | null | undefined

/** What a part takes: its variants, and anything else an element does. */
export type Props = {
  /** variants, each adding `Base-variant` to the class; falsy ones drop */
  mod?: Mod | Mod[]
  /** more classes, after the part's own */
  className?: string
  /** more classes, as HTML names them: `className` too */
  class?: string
  /** the element itself, as `ref` would give it (a function component
   * cannot forward `ref`) */
  elRef?: unknown
  /** where this part links to */
  href?: string
  /** the element to render, where the page's outline wants another, or a
   * part to draw this one as */
  as?: string | Part
  children?: ReactNode
  /** Escape behavior for a part that takes onCancel. */
  overlay?: Pick<OverlayOptions, 'opener' | 'blur'>
  [x: string]: unknown
}

/** A component `el()` made. */
export type Part = FunctionComponent<Props>

type Attrs = Record<string, unknown>

let ADDRESSES: Record<string, (at: unknown) => string | undefined> = {
  href: safeHref,
  src: safeSrc,
  action: safeHref,
  formAction: safeHref,
  formaction: safeHref,
}

/** The link around this point of the tree: what an `href` inside it means. */
export let Surround: Context<{ href?: string }> = createContext({})

// Whether a prop could run as a script: an address that is none, or a handler
// given as words. A function is the page's own code.
let runs = (name: string, v: unknown): boolean =>
  v != null && typeof v != 'function' &&
  (Object.hasOwn(ADDRESSES, name)
    ? ADDRESSES[name](v) == null
    : typeof v == 'string' && /^on/i.test(name))

/** An element's props without any that could run as a script. */
export let checked = <P extends object>(props: P): P => {
  let bad = Object.entries(props).filter(([name, v]) => runs(name, v))
  if (!bad.length) return props
  let out = { ...props } as Attrs
  for (let [name] of bad) delete out[name]
  return out as P
}

let face = (
  props: Record<string, unknown>,
  className: string,
  ref: unknown,
  children: ReactNode,
): Record<string, unknown> => ({
  ...checked(props),
  ref,
  className,
  ...(children !== undefined && { children }),
})

type Cancel = (event: Event) => void

// Layers dispatch cancel on their own element, including those using an
// element other than dialog. Listen there so both renderers hear the event.
let OverlayPart = ({ tag, attrs, cancel, overlay }: {
  tag: string
  attrs: Attrs
  cancel?: Cancel
  overlay?: Props['overlay']
}) => {
  let node = useRef<HTMLElement | null>(null)
  let current = useRef({ cancel, overlay })
  current.current = { cancel, overlay }
  let ref = useMemo(() => (at: HTMLElement | null) => {
    node.current = at
    let given = attrs.ref
    if (typeof given == 'function') return given(at)
    if (given) (given as { current: Element | null }).current = at
  }, [attrs.ref])
  useLayoutEffect(() => {
    let at = node.current
    if (!at) return
    overlays(at.ownerDocument, at)
    let handle = (e: Event) => {
      if (e.target == at) current.current.cancel?.(e)
    }
    at.addEventListener('cancel', handle)
    let drop = cancel && tag != 'dialog' && attrs.popover == null &&
        !attrs.hidden
      ? openOverlay(at, () => requestCancel(at), current.current.overlay)
      : undefined
    return () => {
      drop?.()
      at.removeEventListener('cancel', handle)
    }
  }, [tag, !!cancel, attrs.popover, attrs.hidden])
  return h(tag, { ...attrs, ref })
}

let element = (tag: string, attrs: Attrs) => {
  let { onCancel, overlay, ...rest } = attrs
  let cancel = typeof onCancel == 'function' ? onCancel as Cancel : undefined
  return cancel || tag == 'dialog' || rest.popover != null ||
      tag == 'details' &&
        String(rest.className).split(' ').includes('Menu_Fold')
    ? h(OverlayPart, {
      tag,
      attrs: rest,
      cancel,
      overlay: overlay as Props['overlay'],
    })
    : h(tag, rest)
}

let Linked = ({ href, props, names, elRef, children }: {
  href: string
  props: Record<string, unknown>
  names: string
  elRef: unknown
  children: ReactNode
}) => {
  let site = useContext(Site)
  let surround = useMemo(() => ({ href }), [href])
  return h(
    Surround.Provider,
    { value: surround },
    element('a', face(away({ ...props, href }, site), names, elRef, children)),
  )
}

/** The classes a part wears for its variants. */
export let classes = (
  base: string,
  mod: Props['mod'],
  extra?: string,
): string => {
  let names = base
  if (Array.isArray(mod)) {
    for (let m of mod) if (m) names += ` ${base}-${m}`
  } else if (mod) {
    names += ` ${base}-${mod}`
  }
  return extra ? `${names} ${extra}` : names
}

// Which of a part's own tag and the `as` it is given is the element, and
// which the part it is drawn as.
let drawn = (tag: string | Part, as?: string | Part) =>
  typeof as == 'function'
    ? { look: as, tag: typeof tag == 'string' ? tag : undefined }
    : typeof tag == 'function'
    ? { look: tag, tag: as }
    : { tag: as ?? tag }

/** An element of any props: what a drawing returns to a caller that takes one
 * element, under React's types and Preact's alike. */
// deno-lint-ignore no-explicit-any
export type El = ReactElement<any>

/** A part: `tag` (an element, or a part it is drawn as), wearing the class
 * `base`. */
export let el = <P extends Props = Props>(
  tag: string | FunctionComponent<P>,
  base: string,
): FunctionComponent<P> =>
(
  { mod, className, class: named, elRef, children, href: to, as, ...props }:
    Props,
) => {
  let href = to && safeHref(to)
  let extra = className && named ? `${className} ${named}` : className || named
  let names = classes(base, mod, extra)
  let outer = useContext(Surround).href
  let d = drawn(tag as string | Part, as)
  // Drawn as another part, which makes the element and its link.
  if (d.look) {
    return h(d.look, {
      ...props,
      // Left out where nothing names one, so the part's own element stands.
      ...d.tag ? { as: d.tag } : {},
      className: names,
      elRef,
      href,
      children,
    })
  }
  // A part given no children passes none, rather than children that are
  // nothing: a textarea's `value` is its content only when it has none.
  if (href && !outer) return h(Linked, { href, props, names, elRef, children })
  if (href && href != outer) {
    props = { ...props, role: 'link', tabIndex: 0, 'data-href': href }
  }
  return element(d.tag!, face(props, names, elRef, children))
}

/** A block and its elements: `block('section', 'Card', { Head: 'header' })`
 * renders `<section class="Card">`, and carries `Card.Head`, rendering
 * `<header class="Card_Head">`. Each key is the element's name, its value
 * the element's tag, or the part it is. */
export let block = <K extends string>(
  tag: string | Part,
  base: string,
  kids: Record<K, string | Part>,
): Part & Record<K, Part> =>
  Object.assign(
    el(tag, base),
    Object.fromEntries(
      Object.entries<string | Part>(kids).map((
        [k, t],
      ) => [k, el(t, `${base}_${k}`)]),
    ) as Record<K, Part>,
  )

type DrawPart<Node, Child> = (
  props: (Attrs & { as?: string; mod?: Props['mod'] }) | null,
  ...children: Child[]
) => Node

/** A kit block for hosts drawing nodes directly. */
export type DrawBlock<Key extends string> = <Node, Child>(
  draw: (tag: string, props: Attrs, ...children: Child[]) => Node,
) => DrawPart<Node, Child> & Record<Key, DrawPart<Node, Child>>

/** Use the same tags, part names and variants as the React block. */
export let drawBlock = <Key extends string>(
  tag: string,
  base: string,
  tags: Record<Key, string>,
  looks: Partial<Record<Key, string>> = {},
): DrawBlock<Key> =>
<Node, Child>(
  draw: (tag: string, props: Attrs, ...children: Child[]) => Node,
) => {
  let part =
    (tag: string, name: string, look?: string): DrawPart<Node, Child> =>
    (attrs, ...children) => {
      let { as = tag, mod, class: extra, className, ...props } = checked(
        attrs ?? {} as NonNullable<typeof attrs>,
      )
      let names = classes(
        name,
        mod,
        [look, className, extra].filter(Boolean).join(' '),
      )
      return draw(
        props.href ? 'a' : as,
        { ...props, class: names },
        ...children,
      )
    }
  let members = Object.fromEntries(
    Object.entries<string>(tags).map((
      [key, tag],
    ) => [key, part(tag, `${base}_${key}`, looks[key as Key])]),
  ) as Record<Key, DrawPart<Node, Child>>
  return Object.assign(part(tag, base), members)
}
