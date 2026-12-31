// A long document in pieces a reader opens one at a time. The pieces are the
// source itself, cut between blocks and never inside one, so joining them
// gives the document back.
import { headings, parse, type Token } from './structural.ts'

/** One piece: its first section's anchor and title, its text, and every
 * heading in it under the anchor `render` gives that heading. */
export type Section = {
  id: string
  title: string
  body: string
  heads: { depth: number; text: string; id: string }[]
}

type Block = { raw: string; depth: number; heads: Section['heads'] }

let encoder = new TextEncoder()
let size = (blocks: Block[]) =>
  encoder.encode(blocks.map((b) => b.raw).join('')).length

// Runs of blocks, a new one begun wherever `at` says.
let runs = (
  blocks: Block[],
  at: (block: Block, before?: Block) => boolean,
): Block[][] => {
  let out: Block[][] = []
  blocks.forEach((b, i) => {
    if (!out.length || at(b, blocks[i - 1])) out.push([b])
    else out.at(-1)!.push(b)
  })
  return out
}

// A list too long for one piece is cut between its items. The parser leaves
// the last item's newline out, so that item is whatever the others are not.
let items = (block: Block, token: Token, most: number): Block[] => {
  if (token.type != 'list' || size([block]) <= most) return [block]
  let raws: string[] = token.items.map((i: { raw: string }) => i.raw)
  let head = raws.slice(0, -1).join('')
  return block.raw.startsWith(head) && !block.heads.length
    ? [...raws.slice(0, -1), block.raw.slice(head.length)]
      .map((raw) => ({ raw, depth: 0, heads: [] }))
    : [block]
}

// The blank lines after a block are its own, so a cut never falls between a
// heading and what it heads.
let spaced = (tokens: Token[]): Token[] =>
  tokens.reduce<Token[]>((out, t) => {
    let last = out.at(-1)
    if (t.type == 'space' && last) {
      out[out.length - 1] = { ...last, raw: last.raw + t.raw } as Token
    } else out.push(t)
    return out
  }, [])

// Neighbours joined while they fit.
let packed = (groups: Block[][], most: number): Block[][] =>
  groups.reduce<Block[][]>((out, g) => {
    let last = out.at(-1)
    if (last && size([...last, ...g]) <= most) last.push(...g)
    else out.push([...g])
    return out
  }, [])

// A section within `most`, or cut at its subheadings, or between blocks where
// a subsection is itself too long. A heading stays with what follows it.
let fitted = (section: Block[], most: number): Block[][] =>
  size(section) <= most ? [section] : packed(
    runs(section, (b) => b.depth == 3).flatMap((sub) =>
      size(sub) <= most ? [sub] : runs(sub, (_, before) => !before?.depth)
    ),
    most,
  )

/** A document cut at its second-level headings: the `lead` before the first,
 * and a piece for each section. A section over `most` bytes is several
 * pieces, the later ones `<id>-part-2` and on. A single block longer than
 * `most` stays whole. */
export let sections = (
  source: string,
  most: number,
): { lead: string; sections: Section[] } => {
  let tokens = spaced(parse(source, { breaks: false }))
  let names = headings(tokens)
  let blocks = tokens.flatMap((t) =>
    items(
      {
        raw: t.raw,
        depth: t.type == 'heading' ? t.depth : 0,
        heads: names.splice(0, headings([t]).length),
      },
      t,
      most,
    )
  )
  let text = (run: Block[]) => run.map((b) => b.raw).join('')
  let [first = [], ...rest] = runs(blocks, (b) => b.depth == 2)
  let led = first[0]?.depth != 2
  return {
    lead: led ? text(first) : '',
    sections: (led ? rest : [first, ...rest]).flatMap((section) => {
      let { id, text: title } = section[0].heads[0]
      return fitted(section, most).map((run, i) => ({
        id: i ? `${id}-part-${i + 1}` : id,
        title: i ? `${title} (part ${i + 1})` : title,
        body: text(run),
        heads: run.flatMap((b) => b.heads),
      }))
    }),
  }
}
