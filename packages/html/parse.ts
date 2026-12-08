import { type findAll, isTag } from 'domutils'

export { parseDocument } from 'htmlparser2'

type Element = ReturnType<typeof findAll>[number]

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
