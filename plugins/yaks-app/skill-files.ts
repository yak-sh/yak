// A guide page as the plugin's skill: SKILL.md, and for a page too long to
// read at once, a file beside it for each section. Selecting a skill loads its
// SKILL.md whole, so a long page's holds the opening and a list of the files.
import { type Section, sections } from '@yaks/markdown/sections'

export type Guide = {
  slug: string
  title: string
  description: string
  body: string
}

/** The most bytes a file may hold: some agents' tools cut a longer answer. */
export let MOST = 11_000

type Cut = { lead: string; sections: Section[] }

let size = (text: string) => new TextEncoder().encode(text).length
let trim = (text: string) => text.replace(/^\n+/, '').replace(/\n+$/, '')

let cutting = (body: string): Cut =>
  size(body) <= MOST
    ? { lead: body, sections: [] }
    : sections(trim(body) + '\n', MOST)

// The description is JSON-encoded, which is a YAML double-quoted scalar too: a
// page's own sentence may hold a colon or a quote and still land as one
// string. The topic comes first for scanning a mixed skill list; the product
// beside it says where this guide applies.
let front = ({ slug, title, description }: Guide) =>
  `---\nname: ${slug}\ndescription: ${
    JSON.stringify(`${title} (yaks.app). ${description}`)
  }\n---\n\n`

let entry = ({ id, title, heads }: Section) => {
  let under = heads.filter((h) => h.depth == 3).map((h) => h.text)
  return `- [${title}](${id}.md)${under.length ? `: ${under.join('; ')}` : ''}`
}

let index = (cut: Cut) =>
  cut.sections.length
    ? `\n## Sections\n\nThe rest of this page is in the files beside this one, a file for each\nsection. Read the ones your task needs. They are listed in the page's\norder: a section that one of them calls above, below or next is in this list.\n\n${
      cut.sections.map(entry).join('\n')
    }\n`
    : ''

/** Every guide page's skill files, by path under `skills/`. A link to a
 * section of any page leads to the file holding that section. */
export let skillFiles = (guides: Guide[]): Record<string, string> => {
  let cuts = new Map(guides.map((g) => [g.slug, cutting(g.body)]))
  let fileOf = (slug: string, anchor?: string) => {
    let held = anchor &&
      cuts.get(slug)!.sections.find((s) => s.heads.some((h) => h.id == anchor))
    return held ? `${held.id}.md` : 'SKILL.md'
  }
  let linked = (slug: string, text: string) =>
    text
      .replace(
        /\]\(#([^)\s]+)\)/g,
        (all, anchor) =>
          cuts.get(slug)!.sections.length
            ? `](${fileOf(slug, anchor)}#${anchor})`
            : all,
      )
      .replace(
        /\]\((?:\.\/)?([a-z-]+)\.md(?:#([^)\s]+))?\)/g,
        (all, to, anchor) =>
          cuts.has(to)
            ? `](../${to}/${fileOf(to, anchor)}${anchor ? `#${anchor}` : ''})`
            : all,
      )
  return Object.fromEntries(guides.flatMap((g) => {
    let cut = cuts.get(g.slug)!
    return [
      [
        `${g.slug}/SKILL.md`,
        `${front(g)}${trim(linked(g.slug, cut.lead))}\n${index(cut)}`,
      ],
      ...cut.sections.map((s) => [
        `${g.slug}/${s.id}.md`,
        `${trim(linked(g.slug, s.body))}\n`,
      ]),
    ]
  }))
}
