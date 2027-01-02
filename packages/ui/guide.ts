/** The guide uses the page's composition: installed kits, UX specimens and
 * skin coverage, rather than an inventory private to the base package. */
import {
  createElement as h,
  type FunctionComponent,
  type ReactElement,
} from 'react'
import { Catalog } from './Catalog.ts'
import type { Props } from './el.ts'
import { Gallery } from './Gallery.ts'
import { Head } from './Head.ts'
import { Index } from './Index.ts'
import { Stack } from './Stack.ts'
import { composition, groups, kit, rendering } from './kit.ts'
import type { Beside, Composition, Piece } from './theme.ts'

export let title = '@yaks/ui'
type Entry = Pick<Piece, 'description' | 'specimens'> & {
  title?: string
  part?: string
  kit?: string
}
type Entries = Record<string, Entry>

let uiEntries = (kit: string, pieces: Entries, base = false): Entries =>
  Object.fromEntries(
    Object.entries(pieces).map(([part, entry]) => [
      base ? part : `ui/${kit}/${part}`,
      { ...entry, title: part, part, kit },
    ]),
  )

/** The base retains its familiar groups; other kits carry their own names. */
export let sections = (c: Composition): Record<string, Entries> => {
  let out: Record<string, Entries> = {}
  for (let [name, pieces] of Object.entries(c.kits)) {
    if (pieces == kit) {
      for (let [group, parts] of Object.entries(groups)) {
        out[group] = uiEntries(name, parts, true)
      }
    } else out[`ui/${name}`] = uiEntries(name, pieces)
  }
  for (let [name, ux] of Object.entries(c.ux ?? {})) {
    out[`ux/${name}`] = Object.fromEntries(
      Object.entries(ux.components).map((
        [part, entry],
      ) => [`ux/${name}/${part}`, { ...entry, title: part }]),
    )
  }
  return out
}
export let stopsOf = (c: Composition): string[] => [
  title,
  ...Object.entries(sections(c)).flatMap((
    [g, entries],
  ) => [g, ...Object.keys(entries)]),
]
export let stops: string[] = stopsOf(composition)
let entries = (c: Composition): Entries => {
  let out: Entries = {}
  for (let group of Object.values(sections(c))) {
    for (let [id, entry] of Object.entries(group)) {
      if (Object.hasOwn(out, id)) {
        throw new Error(`duplicate guide entry: ${id}`)
      }
      out[id] = entry
    }
  }
  return out
}

let groupTitle = (name: string): string =>
  name.startsWith('ui/')
    ? name.slice(3)
    : name.startsWith('ux/')
    ? `UX ${name.slice(3)}`
    : name

type Dressed = {
  composition?: Composition
  /** each platform's drawings beside the browser's */
  beside?: Record<string, Beside>
}
let { Figure, Caption, Stage } = Gallery

/** Draw examples declared beside a component, in the kit or in an app. */
export let SpecimenGallery = (
  { entries }: {
    entries: Record<string, Pick<Piece, 'description' | 'specimens'>>
  },
): ReactElement =>
  h(
    Catalog,
    {},
    ...Object.entries(entries).map(([name, entry]) =>
      h(Example, { key: name, name: `app/${name}`, title: name, entry })
    ),
  )

let Example = (
  { name, title, entry, skin = 'kit', showSkin, beside = {} }: {
    name: string
    title: string
    entry: Entry
    skin?: 'skin' | 'kit'
    showSkin?: boolean
    beside?: Record<string, Beside>
  },
): ReactElement =>
  h(
    Catalog.Entry,
    { id: name, 'data-skin': skin },
    h(Catalog.Title, {}, title),
    h(Catalog.Sub, {}, entry.description),
    showSkin && h(Catalog.Sub, {}, `${skin} rendering`),
    Object.entries(beside).map(([platform, drawn]) =>
      drawn[name]?.says &&
      h(Catalog.Sub, { key: platform }, `${platform}: ${drawn[name].says}`)
    ),
    Object.keys(beside).length
      ? h(
        Stack,
        {},
        entry.specimens().map(([label, node], i) =>
          h(
            Gallery,
            { key: label, mod: 'beside' },
            h(Figure, {}, h(Caption, {}, label), h(Stage, {}, node)),
            Object.entries(beside).map(([platform, drawn]) => {
              let { says, html } = drawn[name]?.specimens[i] ??
                { says: 'not drawn', html: '' }
              return h(
                Figure,
                { key: platform },
                h(Caption, {}, says ? `${platform}: ${says}` : platform),
                h(Stage, { dangerouslySetInnerHTML: { __html: html } }),
              )
            }),
          )
        ),
      )
      : h(
        Gallery,
        {},
        entry.specimens().map(([label, node]) =>
          h(Figure, { key: label }, h(Caption, {}, label), h(Stage, {}, node))
        ),
      ),
  )

/** One entry, including whether the skin names this part. */
export let Specimens = (
  { name, composition: c = composition, beside }: Dressed & { name: string },
): ReactElement => {
  let part = entries(c)[name]
  if (!part) throw new Error(`unknown guide entry: ${name}`)
  let uiName = part.part ?? (!part.title ? name : undefined)
  let skinned = !!uiName && !!part.kit && !!rendering(c, part.kit, uiName)
  return Example({
    name,
    title: part.title ?? name,
    entry: part,
    skin: skinned ? 'skin' : 'kit',
    showSkin: !!c.skin && !!uiName,
    beside,
  })
}
let Group = (
  { name, composition: c = composition, only, beside }: Dressed & {
    name: string
    only?: string[]
  },
): ReactElement =>
  h(
    Catalog.Group,
    { id: name },
    h(Catalog.Heading, {}, groupTitle(name)),
    Object.entries(sections(c)[name]).filter(([id, entry]) =>
      worn(id, entry, only)
    )
      .map(([id]) =>
        h(Specimens, { key: id, name: id, composition: c, beside })
      ),
  )

// An entry is of a part the host wears, by the part's name.
let worn = (id: string, entry: Entry, only?: string[]) =>
  !only || only.includes(entry.part ?? id) ||
  (!!entry.kit && only.includes(`${entry.kit}/${entry.part ?? id}`))

/** The parts a host wears, under the groups the guide shows them in, as its
 * composition draws them: a site's own style guide shows these beside what
 * it says of itself, so its examples are the kit's and cannot drift. */
export let Worn = (
  { parts: only, composition: c = composition }: Dressed & {
    parts: string[]
  },
): ReactElement =>
  h(
    Catalog,
    {},
    Object.entries(sections(c)).filter(([, entries]) =>
      Object.entries(entries).some(([id, entry]) => worn(id, entry, only))
    ).map(([name]) => h(Group, { key: name, name, composition: c, only })),
  )

/** The same composition as the page being checked. */
export let Guide: FunctionComponent<Dressed> = (
  { composition: c = composition, beside }: Dressed = {},
): ReactElement =>
  h(
    Catalog,
    { id: title },
    h(
      Head,
      {},
      h(Head.Title, {}, title),
      h(
        Head.Sub,
        {},
        'Every kit, every variant. Browser and terminal share the same parts.',
      ),
    ),
    Object.keys(sections(c)).map((name) =>
      h(Group, { key: name, name, composition: c, beside })
    ),
  )
export let Page = (
  { stop, composition: c = composition }: Dressed & { stop: string },
): ReactElement<{ composition: Composition }> | ReactElement =>
  stop == title ? h(Guide, { composition: c }) : h(
    Catalog,
    {},
    sections(c)[stop]
      ? h(Group, { name: stop, composition: c })
      : h(Specimens, { name: stop, composition: c }),
  )
export let Contents = (
  { entry, composition: c = composition }: Dressed & {
    entry: (stop: string) => Props
  },
): ReactElement =>
  h(
    Index,
    {},
    h(Index.Group, {}, h(Index.Head, entry(title), title)),
    Object.entries(sections(c)).map(([g, parts]) =>
      h(
        Index.Group,
        { key: g },
        h(Index.Head, entry(g), groupTitle(g)),
        Object.entries(parts).map(([p, part]) =>
          h(Index.Item, { key: p, ...entry(p) }, part.title ?? p)
        ),
      )
    ),
  )
