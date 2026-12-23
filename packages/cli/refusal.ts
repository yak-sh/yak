import { REFUSAL_CODE } from '@yaks/tools/errors'
import type { Grammar } from './args.ts'
import type { Result } from './roster.ts'
import { exampleOf, sketch } from './show.ts'

/** The refusal code the MCP door sends, independent of its human text. */
export let refusedBy = (said: Result): string | undefined => {
  let code = said._meta?.[REFUSAL_CODE]
  return typeof code == 'string' ? code : undefined
}

/** Say the reason at the CLI boundary, followed by the line to retry if the
 * command's arguments were wrong. An older MCP server may already lead with
 * its tool name; remove that prefix, not occurrences in the caller's data. */
export let refusal = (
  message: string,
  code: string,
  t: Grammar,
  command: string,
): string => {
  let name = t.name ?? ''
  let legacy = name !== '' && message.startsWith(`${name} `)
  let prefixed = name !== '' && message.startsWith(`${name}: `)
  let reason = legacy || prefixed
    ? message.slice(name.length + (prefixed ? 2 : 1))
    : message
  let words = `${command}: ${reason}`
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
