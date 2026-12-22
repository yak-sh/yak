// What reaches the terminal: the tool listing and the help pages, both
// generated from a tool's own input schema, and the boundary everything
// printed crosses first.
//
// Anything printed here may have come from a remote server, so it passes
// through `safe` first: control characters are stripped, tabs become spaces
// chosen here rather than cursor movement chosen by the terminal, and only
// `\n` survives. A tool's output is content, never an escape sequence.

import { clearable, type Grammar } from './args.ts'
import { commandOf, type Prop, type Schema, titleOf, typeOf } from './tool.ts'

// deno-lint-ignore no-control-regex -- control characters are the subject
let ctrl = /[\x00-\x1f\x7f-\x9f]/g

/** Text from a server, with every escape sequence a terminal could act on
 * removed. */
export let safe = (text: string): string =>
  text.replaceAll('\t', '  ').replace(ctrl, (c) => c == '\n' ? c : '')

let pad = (s: string, n: number): string => s.padEnd(n)

/** Every tool, one per line, with the short label that says what it is. */
export let toolLines = (
  tools: (Grammar & { title?: string; description?: string })[],
): string => {
  let wide = Math.max(0, ...tools.map((t) => commandOf(t).length))
  return tools
    .map((t) => `  ${pad(commandOf(t), wide)}  ${titleOf(t)}`.trimEnd())
    .join('\n')
}

// `--name <type>`, as it is typed: a boolean is the flag alone.
let option = (name: string, p: Prop | undefined): string =>
  `--${name} ${typeOf(p) == 'boolean' ? '' : `<${typeOf(p)}>`}`.trim()

// A tool's properties in the two ways a command line writes them: the bare
// words, in order, and every other property as an option.
let parts = (t: Grammar, omit: readonly string[] = []) => {
  let schema = (t.inputSchema ?? {}) as Schema
  let props = schema.properties ?? {}
  let need = new Set(schema.required ?? [])
  let names = (t.positional ?? []).map((n) => n.replace(/\.\.\.$/, ''))
  return {
    props,
    need,
    words: (t.positional ?? []).map((n, i) => ({
      name: names[i],
      label: need.has(names[i]) ? `<${n}>` : `[${n}]`,
    })),
    named: Object.keys(props).filter(
      (n) =>
        !names.includes(n) && n != t.forward && !omit.includes(n) &&
        !props[n]?.secret,
    ),
    // A key or password is asked for, never typed on the line.
    asked: Object.keys(props).filter((n) =>
      !names.includes(n) && props[n]?.secret
    ),
  }
}

/**
 * The argument part of the command line to type: the positional arguments in
 * order, then every other property as an option, in brackets where it is
 * optional. The tool's own schema is the whole grammar, so this is the only
 * place that decides how a tool is written on a command line. `bare` leaves the
 * options out: the positional arguments alone, as a listing shows them.
 */
export let sketch = (
  t: Grammar,
  omit: readonly string[] = [],
  bare = false,
): string => {
  let { props, need, words, named } = parts(t, omit)
  return [
    ...words.map((w) => w.label),
    ...(t.forward ? ['[arguments ...]'] : []),
    ...(bare ? [] : named).map((n) =>
      need.has(n) ? option(n, props[n]) : `[${option(n, props[n])}]`
    ),
    ...(!bare && clearable(t).length ? ['[--clear <field>]'] : []),
  ].join(' ')
}

/** The whole command line to type, without the program's own name. */
export let lineOf = (
  t: Grammar,
  omit: readonly string[] = [],
): string => `${commandOf(t)} ${sketch(t, omit)}`.trimEnd()

// Rows of a label and what it means, the labels padded to one column.
let table = (rows: [string, string][]): string[] => {
  let wide = Math.max(0, ...rows.map(([label]) => label.length))
  return rows.map(([label, about]) =>
    `  ${pad(label, wide)}  ${about}`.trimEnd()
  )
}

/**
 * One tool's help page, each argument and option written as it is typed: the
 * usage line, what the tool is for, a row per positional argument (`<name>`,
 * or `[name]` when optional), a row per option (`--name <type>`) saying
 * whether it is required, and what the schema says of each.
 */
export let toolHelp = (
  t: Grammar & { description?: string },
  program = 'yak',
): string => {
  let { props, need, words, named, asked } = parts(t)
  let about = (n: string): string => {
    let p = props[n] ?? {}
    return [
      p.description ?? '',
      p.secret ? 'read from a hidden prompt, or stdin' : '',
      p.enum ? `one of ${p.enum.join(', ')}` : '',
      p.default !== undefined ? `default ${JSON.stringify(p.default)}` : '',
    ].filter(Boolean).join(' — ')
  }
  let must = named.some((n) => need.has(n))
  let clears = clearable(t)
  let options: [string, string][] = [
    ...named.map((n): [string, string] => [
      option(n, props[n]),
      (must ? pad(need.has(n) ? 'required' : '', 10) : '') + about(n),
    ]),
    ...asked.map((n): [string, string] => [
      n,
      (must ? pad('', 10) : '') + about(n),
    ]),
    ...(clears.length
      ? [[
        '--clear <field>',
        (must ? pad('', 10) : '') +
        `Clear ${clears.join(', ')}; repeat for more.`,
      ] as [string, string]]
      : []),
  ]
  return [
    `Usage: ${program} ${lineOf(t)}`.trimEnd(),
    ...(t.description ? ['', wrap(t.description, 76, '  ')] : []),
    ...(words.length
      ? ['', 'Arguments:', ...table(words.map((w) => [w.label, about(w.name)]))]
      : []),
    ...(options.length ? ['', 'Options:', ...table(options)] : []),
    ...(words.length || options.length ? [] : ['', '  (no arguments)']),
    ...(Object.values(props).some((p) => typeOf(p) == 'string')
      ? [
        '',
        `  A value written @path is read from that file, and - from stdin,`,
        `  so text of several lines (a list, a body) needs no shell quoting.`,
      ]
      : []),
    '',
    `Global options: ${program} help --global`,
  ].join('\n')
}

/** Wrap prose to a width, so a description written for a model is readable in
 * a terminal. */
export let wrap = (text: string, width: number, lead = ''): string => {
  let out: string[] = []
  for (let para of text.split('\n')) {
    let line = lead
    for (let word of para.split(/\s+/).filter(Boolean)) {
      if (line.length > lead.length && line.length + 1 + word.length > width) {
        out.push(line)
        line = lead
      }
      line += (line.length > lead.length ? ' ' : '') + word
    }
    out.push(line)
  }
  return out.join('\n')
}
