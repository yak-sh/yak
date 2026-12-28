/**
 * How the directory reads in a browsing app: a person, a space and an app each
 * by its name, with its address under it, and the pages the sidebar offers.
 * Each page is in the directory's own order, most recently active first. Test
 * accounts and what is theirs are on a page of their own.
 *
 * @module
 */
import type { Line } from '@yaks/ui/SideNav'
// @ts-types="@yaks/ui/lucide"
import FlaskConical from 'lucide/dist/esm/icons/flask-conical.mjs'
// @ts-types="@yaks/ui/lucide"
import Globe from 'lucide/dist/esm/icons/globe.mjs'
// @ts-types="@yaks/ui/lucide"
import LayoutGrid from 'lucide/dist/esm/icons/layout-grid.mjs'
// @ts-types="@yaks/ui/lucide"
import Users from 'lucide/dist/esm/icons/users.mjs'
import { parse } from '@yaks/query/core'
import { define, type H, type Registry, type RenderContext } from '@yaks/render'
import type { Shown } from '@yaks/render/views'
import type { Bundle, Comp } from '@yaks/graph/bundle'
import { personName } from '@yaks/dashboard/stamps'
import type { View } from '@yaks/inspect'

type Ctx<Node> = RenderContext<Node> & Partial<Shown<Node>>

let str = (b: Bundle, comp: string, prop: string) => {
  let v = (b[comp] as Comp | undefined)?.[prop]
  return typeof v == 'string' ? v : ''
}

/** What a directory row is called. */
export let nameOf = (b: Bundle): string =>
  b.space
    ? str(b, 'space', 'slug')
    : b.app
    ? str(b, 'doc', 'title') || str(b, 'app', 'slug')
    : personName(b)

let title = <Node>(b: Bundle, h: H<Node>) => h('span', null, nameOf(b))

let tile = <Node>(b: Bundle, h: H<Node>, context: RenderContext<Node>) => {
  let ctx = context as Ctx<Node>
  let space = str(b, 'app', 'space')
  let sub = [
    b.space
      ? str(b, 'doc', 'title')
      : b.app
      ? [space && ctx.name?.(space), str(b, 'app', 'slug')]
        .filter(Boolean).join('/')
      : str(b, 'email', 'address') || str(b, 'phone', 'number'),
    b.app ? str(b, 'app', 'access') : '',
    b.trashed ? 'in the trash' : '',
  ].filter(Boolean).join(' · ')
  return h(
    'a',
    { class: 'Tile', href: ctx.link?.(b.entity.eid) },
    h(
      'span',
      { class: 'Tile_Text' },
      h(
        'span',
        { class: 'Tile_Line' },
        h('span', { class: 'Tile_Title' }, nameOf(b)),
      ),
      sub ? [' ', h('span', { class: 'Tile_Sub' }, sub)] : null,
    ),
  )
}

/** Draws a person, a space or an app by name. */
export let views: Registry = define(
  ['.person', '.space', '.app'].flatMap((kind) => [
    { view: 'Title', match: parse(kind), render: title },
    // As specific as a document's own title, and more.
    { view: 'Title', match: parse(`${kind} .doc.title`), render: title },
    { view: 'Tile', match: parse(kind), render: tile },
    { view: 'List.Tile', match: parse(kind), render: tile },
  ]),
)

let listed = (kind: string) =>
  `.directory_order.visible_kind=${kind}&.order=-directory_order.at&*`

/** The head of a space's and an app's page, as the inspector draws it. */
export let inspectViews = (): Promise<View[]> =>
  import('./inspect.ts').then((m) => m.inspectViews)

/** The pages the sidebar offers. */
export let places: Line[] = [
  {
    href: '/people',
    label: 'People',
    icon: Users,
    needs: ['directory_order'],
    page: { query: listed('person') },
  },
  {
    href: '/spaces',
    label: 'Spaces',
    icon: Globe,
    needs: ['directory_order'],
    page: { query: listed('space') },
  },
  {
    href: '/apps',
    label: 'Apps',
    icon: LayoutGrid,
    needs: ['directory_order'],
    page: { query: listed('app') },
  },
  {
    href: '/tests',
    label: 'Test accounts',
    icon: FlaskConical,
    needs: ['test', 'directory_order'],
    page: { query: '.test&.directory_order&.order=-directory_order.at&*' },
  },
]
