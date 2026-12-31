// `said_about`: what people said before about a part of the code or a screen,
// for whoever is about to ask for a change to it. A path or a name is followed
// through its lines' history, as an edit to them is (./before.ts). Plain words
// find the blocks of code they describe (@yaks/git/blocks), then what was said
// behind those, and what was said nearest the words in meaning.
import { behind, type Span } from '@yaks/git/behind'
import { type Block, blocksAbout } from '@yaks/git/blocks'
import { type Run, run } from '@yaks/git/land'
import type { Bundle, Graph } from '@yaks/graph'
import type { Meaning } from '@yaks/host'
import { QUOTED, screens } from '@yaks/memory/earlier'
import { CallError } from '@yaks/tools/errors'
import { newest, settled, settledSaid } from './settled.ts'
import { fits, likeliest, measured, nearing, weighed } from './weigh.ts'

/** The part asked about, named one way. */
export type Part = {
  path?: string
  lines?: string
  name?: string
  words?: string
}

/** What the answer is read with. */
export type Asking = {
  git?: Run
  person?: string
  meaning?: Meaning
}

// How many places a name is followed from.
let PLACES = 12

// How many words the history of a part answers with, the likeliest first: a
// part named exactly, and one only described. And how many of the person's
// words are added to a description by meaning alone.
let MOST = 20
let DESCRIBED = 6
let NEAR = 6

// How many blocks of code a description is followed into. Over eleven
// descriptions, 16 took about twice as long as 8 and what they added was mostly
// about something else (T-13016).
let BLOCKS = 8

// How near a description its words must be: those behind a large commit, and
// those behind one small enough to be about its lines. A description is short,
// so unrelated words sit nearer it than they do to code.
let FLOORS = { near: .7, small: .55 }

type Hit = { path: string; line: number; text: string }

let hits = (out: string): Hit[] =>
  out.split('\n').flatMap((row) => {
    let m = /^HEAD:(.+?):(\d+):(.*)$/.exec(row)
    return m ? [{ path: m[1], line: Number(m[2]), text: m[3] }] : []
  })

let escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Whether a line defines `name`: a declaration, a property or a CSS class.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(defines('let STANDING: Record<', 'STANDING'), true)
 * equal(defines('.Card_Link:hover {', 'Card_Link'), true)
 * equal(defines('  status(...STANDING[c])', 'STANDING'), false)
 * ```
 */
export let defines = (text: string, name: string): boolean => {
  let n = escaped(name)
  return new RegExp(
    `\\b(let|const|var|function|class|type|interface|enum)\\s+${n}(?![\\w$])` +
      `|^\\s*\\.${n}(?![\\w-]).*[{,]\\s*$|^\\s*['"]?${n}['"]?\\s*[:(]`,
  ).test(text)
}

/**
 * The last line of what starts at `from` (counted from 1): the line before the
 * next one as shallow as it that does not close it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(endOf(['let a = {', '  b: 1,', '}', 'let c = 2'], 1), 3)
 * equal(endOf(['let a = 1', 'let c = 2'], 1), 1)
 * ```
 */
export let endOf = (lines: string[], from: number): number => {
  let deep = (s: string) => s.length - s.trimStart().length
  let start = deep(lines[from - 1] ?? '')
  let end = from
  for (let i = from; i < lines.length; i++) {
    let line = lines[i]
    if (!line.trim()) continue
    if (deep(line) <= start && !/^\s*[}\])>]/.test(line)) break
    end = i + 1
  }
  return end
}

let textOf = (lines: string[], { from, to }: { from: number; to: number }) =>
  lines.slice(from - 1, to).join('\n')

let read = async (git: Run, root: string, path: string) => {
  let file = await git(['show', `HEAD:${path}`], root)
  return file.ok ? file.out.split('\n') : []
}

let linesOf = (said: string): { from: number; to: number } => {
  let m = /^(\d+)(?:\s*[-,:]\s*(\d+))?$/.exec(said.trim())
  if (!m) throw new CallError('lines', 'Give lines as 280 or 280-300.')
  return { from: Number(m[1]), to: Number(m[2] ?? m[1]) }
}

// The lines a part is: those given, or what defines the name.
let blocksIn = async (git: Run, root: string, part: Part): Promise<Block[]> => {
  let { path, lines, name } = part
  if (path && lines) {
    let span: Span = { path, ...linesOf(lines) }
    return [{ ...span, text: textOf(await read(git, root, path), span) }]
  }
  let found = await git(
    ['grep', '-n', '-I', '-w', '-F', '-e', name!, 'HEAD', '--'],
    root,
  )
  return await Promise.all(
    hits(found.out).filter((h) => defines(h.text, name!)).slice(0, PLACES)
      .map(async ({ path, line }) => {
        let all = await read(git, root, path)
        let span = { from: line, to: Math.max(line, endOf(all, line)) }
        return { path, ...span, text: textOf(all, span) }
      }),
  )
}

// What was said behind a part, the likeliest to be about it first.
let behindPart = async (
  g: Graph,
  git: Run,
  root: string,
  part: Part,
  meaning?: Meaning,
): Promise<Bundle[]> => {
  let { path, lines, words } = part
  let said = (all: { said: Bundle }[], most: number) =>
    all.slice(0, most).map((w) => w.said)
  if (words) {
    let blocks = await blocksAbout(git, root, words, BLOCKS)
    let all = await weighed(g, git, root, 'HEAD', blocks.map((b) => [b]))
    let near = await nearing(all, [words], meaning)
    return said(likeliest(near, true).filter((w) => fits(w, FLOORS)), DESCRIBED)
  }
  if (path && !lines) {
    let log = await git(
      ['log', '--follow', '--format=%H', 'HEAD', '--', path],
      root,
    )
    let shas = log.ok ? log.out.split('\n').filter(Boolean) : []
    let all = await measured(git, root, await settled(g, shas))
    return said(all.sort((a, b) => a.size - b.size), MOST)
  }
  let blocks = await blocksIn(git, root, part)
  let found = await settled(g, await behind(git, root, 'HEAD', blocks))
  let texts = blocks.map((b) => `${b.path}\n${b.text}`)
  let all = await nearing(await measured(git, root, found), texts, meaning)
  return said(likeliest(all), MOST)
}

// What the graph's person said nearest `words` in meaning.
let nearest = async (
  g: Graph,
  words: string,
  { person, meaning }: Asking,
): Promise<Bundle[]> => {
  if (!person || !meaning) return []
  let by = (await g.address([person])).get(person) ?? person
  let [within] = await screens(g, by)
  let near = (await meaning(words, { within, limit: NEAR, excerpts: false }))
    .filter((h) => h.similarity >= QUOTED).map((h) => h.entity)
  if (!near.length) return []
  return (await g.get(near)).filter((b) =>
    (b.created as { by?: string } | undefined)?.by == by
  )
}

/** What people said about `part`, asked from the checkout at `cwd`. */
export let about = async (
  g: Graph,
  cwd: string,
  part: Part,
  asking: Asking = {},
): Promise<string> => {
  let { git = run } = asking
  let { path, name, words } = part
  if ([path, name, words].filter(Boolean).length != 1) {
    throw new CallError('part', 'Name the part one way: path, name or words.')
  }
  let top = cwd ? await git(['rev-parse', '--show-toplevel'], cwd) : undefined
  if (!top?.ok && !words) {
    throw new CallError('cwd', `${cwd || 'This call'} is in no checkout`)
  }
  let [lines, near] = await Promise.all([
    top?.ok ? behindPart(g, git, top.out.trim(), part, asking.meaning) : [],
    words ? nearest(g, words, asking) : [],
  ])
  let said = [
    ...new Map([...lines, ...near].map((b) => [b.entity.eid, b])).values(),
  ]
  let what = path
    ? `${path}${part.lines ? ` lines ${part.lines}` : ''}`
    : name ?? `"${words}"`
  return await settledSaid(g, newest(said), what) ||
    `Nothing found that a person said about ${what}.`
}
