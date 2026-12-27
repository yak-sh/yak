// How an entity that moved to another store draws, in a browser and a
// terminal: where it went, as a link to it there.

import { parse } from '@yaks/query/core'
import {
  type Bundle,
  type Child,
  define,
  type H,
  type Registry,
} from '@yaks/render'
import { type Moved, movedTo } from './moved.ts'

// The sentence a page says in place of the body the entity took with it.
let body = <Node>(b: Bundle, h: H<Node>): Node => {
  let to = movedTo(b)
  let where: Child<Node> = to
    ? h('a', { href: to.href }, to.label)
    : 'another store'
  return h('p', { class: 'Moved' }, 'Moved to ', where, '.')
}

let tile = <Node>(b: Bundle, h: H<Node>): Node => {
  let to = movedTo(b)
  return h(
    'a',
    { class: 'Tile', href: to?.href, 'data-eid': b.entity.eid },
    h('span', { class: 'Tile_Id' }, to?.label),
    ' ',
    h('span', { class: 'Tile_Title' }, 'moved'),
  )
}

/** What draws a `moved` entity: its title, the sentence in place of its body,
 * and its row in a list. A page of it is the one every entity has, so what
 * still links to it stands beside. */
export let views: Registry = define([
  {
    view: 'Title',
    match: parse('.moved'),
    render: (b, h) =>
      h(
        'span',
        null,
        `Moved to ${(b.moved as Moved).host ?? 'another store'}`,
      ),
  },
  { view: 'Body', match: parse('.moved'), render: body },
  { view: 'Tile', match: parse('.moved'), render: tile },
])
