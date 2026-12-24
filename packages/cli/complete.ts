// Tab completion: what could come next on the command line, read off the same
// schema that runs it.
//
// Nothing here declares anything a second time. The subcommand names are the
// tools' nouns and verbs, the options are their input schemas' properties, and
// what a value may be is whatever the property declares about itself — an
// `enum` offers its members, a boolean offers true and false, `examples` offer
// themselves. The two that need the graph — `ref`, which names a component,
// and `search`, which marks full-text indexed text — are delegated to the
// caller, because a command-line client has no graph and should not grow one.
//
//   complete(tools, 'session li')        → ['list']
//   complete(tools, 'session list --')   → ['--all', '--limit', '--scope']
//   complete(tools, 'session list --status ') → ['done', 'open']
//
// A shell's completion hook passes its words; the harness's `:` prompt passes
// the whole line. Both are the same question, so both go through this one
// function.

import { commandOf, type Prop, type Schema, typeOf } from './tool.ts'
import {
  clearable,
  commandFor,
  type Grammar,
  scanned,
  tokensIn,
} from './args.ts'

/** The two answers only a graph can give. Left out, a `ref` or a full-text
 * argument simply offers nothing, which is all a client with no connection
 * knows. */
export type Lookup = {
  /** the entities carrying `comp`, as the ids a person would type */
  ids?: (comp: string, prefix: string) => string[] | Promise<string[]>
  /** what the full-text index finds for a partial word */
  hits?: (prefix: string) => string[] | Promise<string[]>
}

// Split the line into the words completion is about: the last one is the word
// being typed, empty where the line ended in a space. An argv array (a shell
// hook's COMP_WORDS) is already in that form.
let wordsIn = (line: string | readonly string[]): string[] =>
  typeof line == 'string' ? tokensIn(line, true).map((w) => w.value) : [...line]

/** Quote a replacement word so parsing it yields the offered value. Shell
 * argv callers already own quoting and receive raw values instead. */
export let quoted = (word: string): string => {
  let eq = word.startsWith('--') ? word.indexOf('=') : -1
  if (eq >= 0) return word.slice(0, eq + 1) + quoted(word.slice(eq + 1))
  return /[\s"'\\]/.test(word) || !word
    ? '"' + word.replace(/[\\"]/g, '\\$&') + '"'
    : word
}

let props = (t: Grammar): Record<string, Prop> =>
  ((t.inputSchema ?? {}) as Schema).properties ?? {}

// Every word a tool answers to as its first: a two-word tool answers to both
// of its words, because the two may be typed in either order.
let firsts = (tools: readonly Grammar[]): string[] =>
  tools.flatMap((t) => t.noun && t.verb ? [t.noun, t.verb] : [commandOf(t)])

// The other word of a pair, given one of them.
let seconds = (tools: readonly Grammar[], said: string): string[] =>
  tools.flatMap((t) =>
    !t.noun || !t.verb
      ? []
      : t.noun == said
      ? [t.verb]
      : t.verb == said
      ? [t.noun]
      : []
  )

// What one argument's value may be. Everything but the last two sources is in
// the schema itself.
let values = async (
  p: Prop | undefined,
  partial: string,
  look: Lookup,
): Promise<string[]> => {
  if (!p) return []
  if (p.enum) return p.enum.map(String)
  if (typeOf(p) == 'boolean') return ['true', 'false']
  let said = (p.examples ?? []).map(String)
  if (p.ref && look.ids) said.push(...await look.ids(p.ref, partial))
  if (p.search && look.hits) said.push(...await look.hits(partial))
  return said
}

let kept = (said: string[], partial: string): string[] =>
  [...new Set(said)].filter((w) =>
    w.toLowerCase().startsWith(partial.toLowerCase())
  ).sort()

/**
 * What could come next, given the tools and the line so far. Each result is a
 * whole word, never the remaining characters — a shell hook and the harness's
 * `:` prompt both replace the word being typed.
 */
export let complete = async (
  tools: readonly Grammar[],
  line: string | readonly string[],
  look: Lookup = {},
): Promise<string[]> => {
  let words = wordsIn(line)
  let partial = words.at(-1) ?? ''
  let head = words.slice(0, -1)
  if (!head.length) return kept(firsts(tools), partial)
  let found = commandFor(tools, head)
  // One word in and no tool matched: it must be half of a two-word pair, and
  // what may follow it is the other half.
  if (!found) {
    return head.length == 1 ? kept(seconds(tools, head[0]), partial) : []
  }
  let t = found.verb
  let names = Object.keys(props(t)).filter((n) => !props(t)[n]?.deprecated)
  let clearing = clearable(t)
  if (clearing.length) names.push('clear')
  let state
  try {
    state = scanned(t, found.args, true)
  } catch {
    return []
  }
  let emit = (said: string[]) =>
    typeof line == 'string' ? said.map(quoted) : said
  if (!state.literal && partial.startsWith('--')) {
    if (state.pending) return []
    let [name, ...rest] = partial.slice(2).split('=')
    // `--name=` introduces a value, in the one form that accepts a value
    // beginning with a dash.
    if (rest.length) {
      let said = name == 'clear' && clearing.length
        ? clearing
        : await values(props(t)[name], rest.join('='), look)
      return emit(kept(said.map((v) => `--${name}=${v}`), partial))
    }
    return kept(
      // A secret is never typed on the line, so it is never offered.
      names.filter((n) => !state.given.has(n) && !props(t)[n]?.secret)
        .map((n) => `--${n}`),
      partial,
    )
  }
  return emit(
    kept(
      state.awaiting == 'clear' && clearing.length
        ? clearing
        : await values(props(t)[state.awaiting ?? ''], partial, look),
      partial,
    ),
  )
}

/** What a program reads off a line before its command: the options it offers
 * there, and the words left once those and their values are taken out. */
export type Program = {
  options: readonly string[]
  rest: (words: string[]) => string[]
}

/**
 * What a shell's Tab is answered with: the line up to the cursor as it was
 * typed, the program's own name first. Each answer is a whole word, quoted so
 * the shell reads it back as the value.
 *
 * ```ts
 * await typed([{ noun: 'session', verb: 'list' }], 'yak session li')
 * // ['list']
 * ```
 */
export let typed = async (
  tools: readonly Grammar[],
  line: string,
  program: Program = { options: [], rest: (words) => words },
  look: Lookup = {},
): Promise<string[]> => {
  let words = tokensIn(line, true).map((w) => w.value).slice(1)
  let partial = words.at(-1) ?? ''
  let head = program.rest(words.slice(0, -1))
  let said = (await complete(tools, [...head, partial], look)).map(quoted)
  return head.length || !partial.startsWith('--')
    ? said
    : kept([...said, ...program.options.map((n) => `--${n}`)], partial)
}

/** The shells {@link script} writes a hook for. */
export let SHELLS = ['bash', 'zsh', 'fish'] as const

/**
 * The script that makes a shell ask `<program> complete <line>` on Tab, and
 * offer file names where that answers nothing. `source <(yak completion bash)`
 * loads it.
 */
export let script = (
  shell: typeof SHELLS[number],
  program = 'yak',
): string => {
  let fn = `_${program.replace(/\W/g, '_')}_complete`
  if (shell == 'bash') {
    // Bash splits the word being typed at = and :, and replaces only the
    // last piece, so what precedes it is cut from each answer.
    return `${fn}() {
  local line="\${COMP_LINE:0:COMP_POINT}" IFS=$'\\n'
  local word="\${line##*[[:space:]]}"
  local cut="\${word%"\${word##*[=:]}"}"
  COMPREPLY=($(${program} complete "$line" 2>/dev/null))
  COMPREPLY=("\${COMPREPLY[@]#"$cut"}")
}
complete -o default -F ${fn} ${program}`
  }
  if (shell == 'zsh') {
    return `(( $+functions[compdef] )) || { autoload -U compinit && compinit }
${fn}() {
  local -a said
  said=(\${(f)"$(${program} complete "\${(j: :)words[1,CURRENT]}" 2>/dev/null)"})
  if (( $#said )); then compadd -Q -- $said; else _files; fi
}
compdef ${fn} ${program}`
  }
  return `function ${fn}
  set -l said (${program} complete (commandline -cp) 2>/dev/null)
  if test (count $said) -gt 0
    printf '%s\\n' $said
  else
    __fish_complete_path (commandline -ct)
  end
end
complete -c ${program} -f -a '(${fn})'`
}
