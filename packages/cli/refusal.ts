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

/** Say the reason at the CLI boundary, followed by the line to retry if the
 * command's arguments were wrong. An older MCP server may already lead with
 * its tool name; remove that prefix, not occurrences in the caller's data. */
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
    render ? renderCommands(reason, refs, render) : reason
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
