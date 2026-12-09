import { is, selectAll } from 'css-select'
import { type findAll, isTag } from 'domutils'

export { parseDocument } from 'htmlparser2'

type Element = ReturnType<typeof findAll>[number]
type Node = Element['children'][number]

/** The elements a CSS selector names under `root`, in document order. */
export let select = (query: string, root: Node): Element[] =>
  selectAll<Node, Element>(query, root)

/** Whether an element is one a CSS selector names. */
export let matches = (el: Element, query: string): boolean =>
  is<Node, Element>(el, query)

/** Read elements in document order, leaving template contents in their fragment. */
export let elements = (
  children: Element['children'],
  matches: (tag: Element) => boolean,
): Element[] => {
  let remaining = children.toReversed()
  let found: Element[] = []
  while (remaining.length) {
    let node = remaining.pop()!
    if (!isTag(node)) continue
    if (matches(node)) found.push(node)
    if (node.name == 'template') continue
    for (let i = node.children.length - 1; i >= 0; i--) {
      remaining.push(node.children[i])
    }
  }
  return found
}
