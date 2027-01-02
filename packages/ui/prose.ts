/** Formatted prose for conversation replies and cards. @module */
import { parseUrl } from '@yaks/fp'
import {
  createElement as h,
  Fragment,
  type ReactElement,
  type ReactNode as Node,
} from 'react'
import { blocks, parse, useHost } from '@yaks/markdown'
import { Body } from './Body.ts'
import { Button } from './Button.ts'

// A bare URL is drawn as its hostname.
let shortened = (href: unknown, kids: Node[]): Node[] => {
  let url = typeof href == 'string' && /^https?:/.test(href) &&
    parseUrl(href)
  return url && kids.flat().join('') == href
    ? [url.host.replace(/^www\./, '')]
    : kids
}

// What a link to an act is drawn as: the kit's button that does it, saying
// it in its first words ("Approve" of "Approve: make the recipes public"),
// the whole of them its tooltip, opening in a tab of its own so the page it
// is pressed on stays.
let act = (href: string, kids: Node[]) => {
  let words = kids.flat().filter((k) => typeof k == 'string').join('')
  let [, does] = words.match(/^([^:]{1,24}):\s*\S/) ?? []
  return h(
    Button,
    {
      href,
      mod: 'go',
      target: '_blank',
      rel: 'noopener',
      ...does ? { 'data-tip': words, 'aria-label': words } : {},
    },
    ...does ? [does] : kids,
  )
}

let drawn = (action?: (href: string) => boolean) =>
  ((tag: string, props: Record<string, unknown> | null, ...kids: Node[]) =>
    tag == 'a' && typeof props?.href == 'string' && action?.(props.href)
      ? act(props.href, kids)
      : h(
        tag,
        props,
        ...tag == 'a' ? shortened(props?.href, kids) : kids,
      )) as typeof h

let Prose = (
  { text, action }: { text: string; action?: (href: string) => boolean },
): ReactElement =>
  h(Fragment, null, ...blocks(parse(text), drawn(action), useHost()))

/** Draw Markdown in the kit's Body, with entity links supplied by the page's
 * `Host` from @yaks/markdown, and a link off the page's site opening in a new
 * tab (@yaks/markdown/away). A link whose address `action` picks is an act,
 * such as an approval's: the kit's `Button` that does it, in a tab of its
 * own. */
export let markdown = (
  text: string,
  { action }: { action?: (href: string) => boolean } = {},
): ReactElement => h(Body, { mod: 'flow' }, h(Prose, { text, action }))
