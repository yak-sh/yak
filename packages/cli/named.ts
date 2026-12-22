// The commands a text shows a reader, checked against the commands there are:
// a document that says `yak login` where nothing answers to `login` teaches
// whoever reads it a line that does not run.

import { commandFor, type Grammar } from './args.ts'
import { nearest } from './nearest.ts'
import { commandOf, type Prop, typeOf } from './tool.ts'

/** A `yak …` a text shows that names no command: the line it is on, the
 * words as far as they were read, and the commands it was probably meant to
 * be. */
export type Unknown = { line: number; said: string; nearest: string[] }

// A word that could name a command, without the punctuation a sentence or a
// shell left on it. `<name>`, `…` and `[options]` stand for something else,
// and are no word.
let bare = (word: string | undefined): string | undefined => {
  let w = word?.replace(/[)"'.,:]+$/, '')
  return w && /^[A-Za-z][\w-]*$/.test(w) ? w : undefined
}

// The words after `yak` on each command line a piece of code holds: one per
// command of a pipeline or a `&&` chain, past a prompt and any `NAME=value`.
let typed = (code: string): string[][] =>
  code.split(/&&|\|\||[;|]|\$\(/).flatMap((part) => {
    let m = /^\s*(?:[$>]\s+)?(?:[A-Za-z_]\w*=\S*\s+)*yak\s+(\S.*)$/.exec(part)
    return m ? [m[1].trim().split(/\s+/)] : []
  })

// The one or two words that name the command, past the options typed before
// it. An option that takes a value takes the next word with it.
let named = (words: string[], options: Record<string, Prop>): string[] => {
  let i = 0
  for (; i < words.length && words[i].startsWith('-'); i++) {
    let w = words[i]
    if (w.includes('=')) continue
    let name = w.startsWith('--')
      ? w.slice(2)
      : Object.keys(options).find((n) => options[n].short == w.slice(1)) ?? ''
    if (Object.hasOwn(options, name) && typeOf(options[name]) != 'boolean') i++
  }
  let first = bare(words[i])
  let second = first && bare(words[i + 1])
  return first ? second ? [first, second] : [first] : []
}

/**
 * Every `yak …` a text shows whose words name no command of `tools`. It reads
 * inline code and fenced code, in Markdown or in a source file's comments,
 * and skips the `options` typed before the command (a program's global ones)
 * with their values. A noun alone is fine, since it prints its verbs; a noun
 * with a word that is none of its verbs is not.
 *
 * ```ts
 * unknownIn('Run `yak login` first.', [{ name: 'auth' }])
 * // [{ line: 1, said: 'yak login', nearest: [] }]
 * ```
 */
export let unknownIn = (
  text: string,
  tools: readonly Grammar[],
  options: Record<string, Prop> = {},
): Unknown[] => {
  let fenced = false
  return text.split('\n').flatMap((raw, at): Unknown[] => {
    let line = raw.replace(/^\s*(?:\*|\/\/+)?\s*/, '')
    if (/^(```|~~~)/.test(line)) {
      fenced = !fenced
      return []
    }
    let code = fenced
      ? [line]
      : [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1])
    return code.flatMap(typed).flatMap((words): Unknown[] => {
      let [first, second] = named(words, options)
      if (!first || commandFor(tools, second ? [first, second] : [first])) {
        return []
      }
      let verbs = tools.flatMap((t) =>
        t.noun == first && t.verb ? [t.verb] : []
      )
      if (verbs.length) {
        return second
          ? [{
            line: at + 1,
            said: `yak ${first} ${second}`,
            nearest: nearest(second, verbs).map((v) => `yak ${first} ${v}`),
          }]
          : []
      }
      return [{
        line: at + 1,
        said: `yak ${first}`,
        nearest: nearest(
          first,
          tools.map((t) => t.noun && t.verb ? t.noun : commandOf(t)),
        ).map((c) => `yak ${c}`),
      }]
    })
  })
}

/**
 * One finding as a line to read: where it is, what the text said, and what
 * it probably meant.
 *
 * ```ts
 * reported({ line: 3, said: 'yak login', nearest: ['yak auth'] }, 'a.md')
 * // 'a.md:3  yak login  (did you mean: yak auth?)'
 * ```
 */
export let reported = (found: Unknown, file?: string): string =>
  `${file ? `${file}:` : ''}${found.line}  ${found.said}` +
  (found.nearest.length ? `  (did you mean: ${found.nearest.join(', ')}?)` : '')
