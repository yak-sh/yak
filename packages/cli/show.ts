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

/** The example arguments, preceded by the command as this door spells it. */
export let exampleOf = (t: Grammar, command: string): string | undefined =>
  t.example ? `Example: ${command} ${t.example}` : undefined

// Rows of a label, a mark and what it means: the labels padded to one column,
// the marks to another where any row has one, and the meaning wrapped to the
// page and continued under its own start.
let table = (rows: [string, string, string][]): string[] => {
  let wide = Math.max(0, ...rows.map(([label]) => label.length))
  let marks = Math.max(0, ...rows.map(([, mark]) => mark.length))
  let lead = ' '.repeat(wide + 4 + (marks ? marks + 2 : 0))
  return rows.map(([label, mark, about]) =>
    `  ${pad(label, wide)}  ${marks ? pad(mark, marks + 2) : ''}${
      wrap(about, 80, lead).slice(lead.length)
    }`.trimEnd()
  )
}

// What a schema says of one property.
let about = (p: Prop = {}): string =>
  [
    p.description ?? '',
    p.secret ? 'read from a hidden prompt, or stdin' : '',
    p.enum ? `one of ${p.enum.join(', ')}` : '',
    p.default !== undefined ? `default ${JSON.stringify(p.default)}` : '',
  ].filter(Boolean).join(' — ')

// A row per option, as it is typed, marked where it is required.
let optionRows = (t: Grammar): [string, string, string][] => {
  let { props, need, named } = parts(t)
  let clears = clearable(t)
  return [
    ...named.map((n): [string, string, string] => [
      (props[n]?.short ? `-${props[n].short}, ` : '') + option(n, props[n]),
      need.has(n) ? 'required' : '',
      about(props[n]),
    ]),
    ...(clears.length
      ? [[
        '--clear <field>',
        '',
        `Clear ${clears.join(', ')}; repeat for more.`,
      ] as [string, string, string]]
      : []),
  ]
}

/**
 * A schema's options as the rows a help page prints: `--name <type>`, whether
 * it is required, and what the schema says of it. A program's own flags are a
 * schema too, so they are drawn here like any command's.
 */
export let optionLines = (t: Grammar): string[] => table(optionRows(t))

/**
 * One tool's help page, each argument and option written as it is typed: the
 * usage line, what the tool is for, a row per positional argument (`<name>`,
 * or `[name]` when optional), a row per option (`--name <type>`) saying
 * whether it is required, and what the schema says of each. A `secret`
 * property is no option: it is listed under `Input:`, with how it is given. `where` is the
 * lines under the usage line: where the command runs, and how to reach one of
 * the same name somewhere else.
 */
export let toolHelp = (
  t: Grammar & { description?: string },
  program = 'yak',
  where: readonly string[] = [],
): string => {
  let { props, words, named, asked } = parts(t)
  let options = optionRows(t)
  let example = exampleOf(t, `${program} ${commandOf(t)}`)
  // Where a value is asked for, only an option's text is worth a file.
  let texts = asked.length ? named : Object.keys(props)
  return [
    `Usage: ${program} ${lineOf(t)}`.trimEnd(),
    ...where,
    ...(example ? [example] : []),
    ...(t.description ? ['', wrap(t.description, 76, '  ')] : []),
    ...(words.length
      ? [
        '',
        'Arguments:',
        ...table(words.map((w) => [w.label, '', about(props[w.name])])),
      ]
      : []),
    ...(options.length ? ['', 'Options:', ...table(options)] : []),
    ...(asked.length
      ? [
        '',
        'Input:',
        ...table(asked.map((n) => [n, '', about(props[n])])),
      ]
      : []),
    ...(words.length || options.length || asked.length
      ? []
      : ['', '  (no arguments)']),
    ...(texts.some((n) => typeOf(props[n]) == 'string')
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
