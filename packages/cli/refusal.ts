import {
  type CommandRef,
  REFUSAL_CODE,
  REFUSAL_COMMANDS,
  renderCommands,
} from '@yaks/tools/errors'
import { commandOf, spelling } from './tool.ts'
import type { Grammar } from './args.ts'
import type { Result } from './roster.ts'
import { exampleOf, sketch } from './show.ts'

/** The refusal code the MCP door sends, independent of its human text. */
export let refusedBy = (said: Result): string | undefined => {
  let code = said._meta?.[REFUSAL_CODE]
  return typeof code == 'string' ? code : undefined
}

export let commandsIn = (said: Result): unknown =>
  said._meta?.[REFUSAL_COMMANDS]

let shellWord = (word: string): string =>
  /^[\w./:@%+=,-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\"'\"'")}'`

/** Use the held declaration's spelling without fetching another tool list. */
export let commandLine = (
  ref: CommandRef,
  program: string,
  lookup?: (name: string) => Grammar | undefined,
): string => {
  let tool = lookup?.(ref.name) ??
    { name: ref.name, ...spelling({ name: ref.name }) }
  return [
    program,
    commandOf(tool),
    ...Object.entries(ref.args ?? {}).map(
      ([name, value]) =>
        `--${name}=${
          shellWord(typeof value == 'string' ? value : JSON.stringify(value))
        }`,
    ),
  ].join(' ')
}

// The MCP door leads a refusal with the refused tool's name and places its
// command references in the words after it. `yak command <tool>` runs under
// another name, so that lead is still there: move the references past it.
let placed = (text: string, refs: unknown): unknown => {
  let lead = /^[\w-]+: /.exec(text)?.[0].length
  if (!lead || !Array.isArray(refs) || !refs.length) return refs
  let named = (by: number) =>
    refs.every((ref) => ref && text.startsWith(ref.name, ref.start + by))
  return named(0) || !named(lead) ? refs : refs.map((ref) => ({
    ...ref,
    start: ref.start + lead,
    end: ref.end + lead,
  }))
}

/** Say the reason at the CLI boundary, followed by the line to retry if the
 * command's arguments were wrong. An older MCP server may already lead with
 * its tool name; remove that prefix, not occurrences in the caller's data.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { commandLine, refusal } from './refusal.ts'
 *
 * let refs = [{ start: 5, end: 14, name: 'book_list' }]
 * let said = (message: string, name: string) =>
 *   refusal(message, 'missing', { name }, 'yak x', refs, (ref) =>
 *     commandLine(ref, 'yak'))
 * equal(said('book_add: Call book_list.', 'book_add'), 'yak x: Call yak book list.')
 * equal(
 *   said('book_add: Call book_list.', 'command'),
 *   'yak x: book_add: Call yak book list.',
 * )
 * ``` */
export let refusal = (
  message: string,
  code: string,
  t: Grammar,
  command: string,
  refs?: unknown,
  render?: (ref: CommandRef) => string,
): string => {
  let name = t.name ?? ''
  let legacy = name !== '' && message.startsWith(`${name} `)
  let prefixed = name !== '' && message.startsWith(`${name}: `)
  let reason = legacy || prefixed
    ? message.slice(name.length + (prefixed ? 2 : 1))
    : message
  let words = `${command}: ${
    render ? renderCommands(reason, placed(reason, refs), render) : reason
  }`
  if (
    ![
      'usage',
      'arguments',
      'SyntaxError',
      'Unknown',
      'Ambiguous',
      'ShowMissing',
    ]
      .includes(code) && !(legacy && code == 'Refused')
  ) return words
  let example = exampleOf(t, command)
  return [
    words,
    '',
    `Usage: ${command} ${sketch(t)}`.trimEnd(),
    ...(example ? [example] : []),
    `\`${command} --help\` shows every option`,
  ].join('\n')
}
