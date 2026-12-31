// The blocks of code that words describe: "the connection card's status" finds
// the map of status labels, whose text never says those words in that order. A
// block is a run of lines with no blank line in it, which in most code is one
// declaration or style rule under its comment. Git searches the commit itself,
// so nothing is indexed and any repository answers.
import { each, type Span } from './behind.ts'
import type { Run } from './land.ts'

/** Lines of a file, and what they say. */
export type Block = Span & { text: string }

let COMMON = new Set(
  'the and for with that this from into its are was has have not but how what when where which'
    .split(' '),
)

/**
 * The words of a description worth searching for, each once, plurals cut.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(terms("the connection cards' status"), ['connection', 'card', 'status'])
 * ```
 */
export let terms = (words: string): string[] => [
  ...new Set(
    (words.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
      .map((w) => w.length > 3 && /[^su]s$/.test(w) ? w.slice(0, -1) : w)
      .filter((w) => w.length > 2 && !COMMON.has(w)),
  ),
]

/**
 * A file's blocks, in order.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(blocksOf('a.ts', 'let a = 1\n\n// b\nlet b = 2\n'), [
 *   { path: 'a.ts', from: 1, to: 1, text: 'let a = 1' },
 *   { path: 'a.ts', from: 3, to: 4, text: '// b\nlet b = 2' },
 * ])
 * ```
 */
export let blocksOf = (path: string, file: string): Block[] => {
  let out: Block[] = []
  let open: Block | undefined
  for (let [i, line] of file.split('\n').entries()) {
    if (!line.trim()) open = undefined
    else if (open) open.to = i + 1, open.text += `\n${line}`
    else out.push(open = { path, from: i + 1, to: i + 1, text: line })
  }
  return out
}

let count = (text: string, word: string) => text.split(word).length - 1

// The length in lines a block is weighed against, and the shortest it counts
// as: a one-line block naming a word once is not the best account of it.
let LONG = 15
let SHORT = 8

/**
 * How much each of a file's blocks is about `weights`' words: a word counts for
 * its weight, less for each repeat and in a longer block (as BM25 weighs them),
 * and a little where only a neighbouring block or the path says it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let file = blocksOf('card.ts', '// status\nlet a = 1\n\nlet b = 2\n\nlet c = 3')
 * let [a, b, c] = scores(file, new Map([['status', 1]]))
 * equal(a > b && b > c && c == 0, true)
 * ```
 */
export let scores = (
  blocks: Block[],
  weights: Map<string, number>,
): number[] => {
  let texts = blocks.map((b) => b.text.toLowerCase())
  return blocks.map(({ path, from, to }, i) => {
    let long = .25 + .75 * Math.max(SHORT, to - from + 1) / LONG
    let score = 0
    for (let [word, weight] of weights) {
      let beside = [texts[i - 1], texts[i + 1]].some((t) => t?.includes(word))
      let said = count(texts[i], word) + (beside ? .5 : 0)
      let named = path.toLowerCase().includes(word) ? .3 : 0
      score += weight * (said * 2.2 / (said + 1.2 * long) + named)
    }
    return score
  })
}

// Prose, data and tests describe a part without being it.
let CODE = [
  '.',
  ...['*.md', '*.json', '*.jsonl', '*.svg', '*.lock', '*-lock.*']
    .map((p) => `:!${p}`),
  ...['*_test.*', '*.test.*', '*.spec.*'].map((p) => `:!${p}`),
]

// How many files are read whole, the likeliest first.
let FILES = 16

/** The `most` blocks at `HEAD` that `words` are most about, best first. */
export let blocksAbout = async (
  git: Run,
  root: string,
  words: string,
  most = 16,
): Promise<Block[]> => {
  let asked = terms(words)
  if (!asked.length) return []
  let all = await git(['ls-tree', '-r', '--name-only', 'HEAD'], root)
  let total = all.out.split('\n').length
  let weights = new Map<string, number>()
  let files = new Map<string, number>()
  await each(asked, async (word) => {
    let found = await git(
      ['grep', '-c', '-z', '-I', '-i', '-F', '-e', word, 'HEAD', '--', ...CODE],
      root,
    )
    let rows = found.out.split('\n').filter(Boolean).map((r) => r.split('\0'))
    // The rarer a word is, the more it says which part is meant.
    let weight = Math.log(1 + total / (rows.length || 1))
    weights.set(word, weight)
    for (let [at, n] of rows) {
      let path = at.slice('HEAD:'.length)
      let named = path.toLowerCase().includes(word) ? 1 : 0
      let more = weight * (1 + Math.log(Number(n)) / 3 + named)
      files.set(path, (files.get(path) ?? 0) + more)
    }
  })
  let likely = [...files].sort((a, b) => b[1] - a[1]).slice(0, FILES)
  let found: { block: Block; score: number }[] = []
  await each(likely, async ([path]) => {
    let file = await git(['show', `HEAD:${path}`], root)
    if (!file.ok) return
    let blocks = blocksOf(path, file.out)
    let scored = scores(blocks, weights)
    found.push(...blocks.map((block, i) => ({ block, score: scored[i] })))
  })
  return found.sort((a, b) => b.score - a.score).slice(0, most)
    .map((f) => f.block)
}
