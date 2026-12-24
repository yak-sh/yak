// One release and caller determine both the JSON contract and its Markdown.
import { edits, floor, GOVERNED, type Level, stands } from '@yaks/member'
import { schemaOf, templateComponents, type Tools } from '@yaks/tools/declared'
import type { PropSchema, VocabDoc } from '@yaks/vocab'
import type { AgentFormat } from '@yaks/platform/agent-page'
import { appReads, floorsOf } from '@yaks/platform/app-authority'
import { admits } from './app-command.ts'
import { generated, kindsOf } from './app-commands.ts'
import { esc } from '@yaks/platform/escape'
import type { App } from '@yaks/platform/directory-types'

export type Guide = {
  app: Pick<App, 'title' | 'slug' | 'access'>
  who: {
    person: string | null
    role: Level | null
    friend?: boolean
    visit?: unknown
  }
  vocab: VocabDoc
  tools: Tools
  base: string
  approve: string
  page?: string
  scripts?: string[]
  description?: string
  readOnly?: boolean
}

type Access = Pick<Guide, 'who' | 'vocab' | 'tools' | 'readOnly'> & {
  app: Pick<App, 'access'>
}

let accessFor = ({ app, who, vocab, readOnly }: Access) => {
  let reads = appReads(app.access, who)
  let writes = reads && !readOnly && edits(app.access, who.role)
  let floors = floorsOf(vocab, !!who.visit)
  let writable = (name: string) => {
    let spec = vocab.$defs?.[name]
    let minimum = GOVERNED.includes(name)
      ? 'owner'
      : floors[name] ?? spec?.floor
    return writes && !spec?.computed && spec?.sync != 'none' &&
      (minimum == null || stands(who.person, who.role, floor(minimum)))
  }
  return { reads, writes, floors, writable }
}

// Even a command with no floor can be an add_<kind> that writes a
// restricted component. An app grant never covers Operator attachments.
let available = (
  { tools, who, readOnly }: Access,
  { reads, writes, writable }: ReturnType<typeof accessFor>,
): Tools =>
  Object.fromEntries(
    Object.entries(tools).filter(([, tool]) =>
      !readOnly && tool.discoverable !== false &&
      admits(tool, { ...who, reads }) &&
      !Object.values(tool.input).some((arg) => arg.format == 'file') &&
      (tool.query == null || reads) &&
      (tool.apply == null ||
        writes && [...templateComponents(tool.apply)].every(writable))
    ),
  )

export let callableTools = (input: Access): Tools =>
  available(input, accessFor(input))

let actions = (guide: Guide) => {
  let { vocab } = guide
  let access = accessFor(guide)
  let { reads, writes, floors, writable } = access
  let commands = Object.fromEntries(
    Object.entries(available(guide, access))
      .map(([name, tool]) => [name, {
        description: tool.description,
        inputSchema: schemaOf(tool),
        readOnly: tool.query != null || tool.readOnly === true,
      }]),
  )
  let components = Object.fromEntries(
    Object.entries(reads ? vocab.$defs ?? {} : {})
      .filter(([, spec]) =>
        spec.component === true && spec.rule !== true && spec.sync != 'none'
      )
      .map(([name, spec]) => [name, {
        title: spec.title,
        description: spec.description,
        properties: spec.properties,
        required: spec.required,
        floor: floors[name] ?? spec.floor,
        writable: writable(name),
      }]),
  )
  return { reads, writes, commands, components }
}

let quote = (text: string) => "'" + text.replaceAll("'", "'\\''") + "'"
let samples: Record<string, unknown> = {
  integer: 1,
  number: 1,
  boolean: true,
  array: [],
  object: {},
}
let sample = (spec: PropSchema) =>
  spec.examples?.[0] ?? spec.enum?.[0] ?? spec.const ?? spec.default ??
    samples[String(spec.type)] ??
    '…'
let args = (
  properties: Record<string, PropSchema>,
  required: readonly string[],
) =>
  Object.fromEntries(
    required.map((key) => [key, sample(properties[key] ?? {})]),
  )

let examples = (guide: Guide, access: ReturnType<typeof actions>) => {
  let { base, who } = guide
  let { reads, writes, components, commands } = access
  let url = (path: string) => new URL(path, base).href
  let get = url('llms.json')
  let names = Object.keys(components)
  let queries = (reads ? names.length ? names : ['doc'] : []).map((name) => {
    let q = `.${name}&?doc&?alias&limit=3`
    return { name, q, url: get + '?q=' + encodeURIComponent(q) }
  })
  let query = reads ? url('api/query') : undefined
  let apply = writes ? url('api/apply') : undefined
  let command = Object.keys(commands).length ? url('api/command') : undefined
  let curl = 'curl -fsS' +
    (who.person ? ' -H "Authorization: Bearer $TOKEN"' : '')
  let post = (at: string, body: unknown) =>
    curl + ' --json ' + quote(JSON.stringify(body)) + ' ' + quote(at)
  let name = names.find((n) => components[n].writable)
  let spec = name && components[name]
  let first = Object.keys(commands).find((n) => commands[n].readOnly) ??
    Object.keys(commands)[0]
  let input = first && commands[first].inputSchema
  return {
    links: {
      markdown: url('llms.txt?guide=1'),
      json: get + '?guide=1',
      query,
      apply,
      command,
    },
    queries,
    curl: {
      get: query &&
        curl + ' ' + quote(query + '?q=' + encodeURIComponent(queries[0].q)),
      apply: apply && post(apply, {
        entities: [{
          entity: { eid: '$new' },
          doc: { title: '…', body: '…' },
          ...spec &&
            { [name!]: args(spec.properties ?? {}, spec.required ?? []) },
        }],
      }),
      command: command && input &&
        post(command, {
          name: first,
          args: generated(first, commands[first]) && first.startsWith('find_')
            ? { limit: 3 }
            : args(input.properties, input.required),
        }),
    },
  }
}

let describe = (guide: Guide) => {
  let { app, base, page, approve, vocab, scripts, description } = guide
  let access = actions(guide)
  return {
    title: access.reads && app.title || app.slug,
    base,
    page,
    approve,
    description: access.reads
      ? description || vocab.description || vocab.title
      : undefined,
    scripts: access.reads
      ? (scripts ?? []).map((path) => new URL(path, base).href)
      : [],
    kinds: access.reads
      ? kindsOf(vocab).map(({ name, description, is, with: also }) => ({
        name,
        description,
        is,
        with: Object.keys(also),
      }))
      : [],
    ...access,
    ...examples(guide, access),
  }
}

let code = (value: string) => '```sh\n' + value + '\n```'
let fields = (
  properties: Record<string, PropSchema> = {},
  required: readonly string[] = [],
) =>
  Object.entries(properties).map(([key, spec]) =>
    key + (required.includes(key) ? '' : '?') + ': ' +
    (spec.enum?.map((v) => JSON.stringify(v)).join(' | ') ?? spec.type ??
      'unknown') +
    (spec.stamped || spec.computed || spec.readOnly ? ' (read only)' : '')
  ).join(', ')

let markdown = (data: ReturnType<typeof describe>) => {
  let {
    title,
    page,
    base,
    approve,
    description,
    scripts,
    links,
    components,
    commands,
    queries,
    curl,
  } = data
  let names = Object.keys(components)
  return [
    `# ${esc(title)}`,
    description && esc(description),
    [
      page && page != base && `[Page](${page})`,
      `[App](${base})`,
      `[JSON guide and schemas](${links.json})`,
    ].filter(Boolean).join(' · '),
    '## Access',
    data.reads
      ? data.writes
        ? 'Read and write. Visitors can add rows and change their own. Row permissions still apply.'
        : 'Read access. Row permissions still apply.'
      : 'App data requires access.',
    `Guests need no token for public actions. To act for someone, send them [this approval link](${approve}). They can grant a short-lived token for this app and choose whether to include writes and commands. Add \`-H "Authorization: Bearer $TOKEN"\` to curl requests to this app. Keep the token private.`,
    ...data.reads
      ? [
        '## Pages and sharing',
        'A URL fragment (#…) stays in the client and grants no access. Keep it from the original link. Look for the app’s route, alias and sharing formats in the shapes and page scripts. Follow imports if needed. With GET alone you can read rows and, if the app supports it, build a link that encodes the content directly. Saving requires POST.',
        ...scripts.map((url) => `- [${new URL(url).pathname}](${url})`),
        '## Data',
        'Rows have entity{eid} and components such as doc{title, body} and alias{name}. A ? marks an optional field.',
        ...Object.entries(components).map(([name, spec]) =>
          `- \`${name}{${fields(spec.properties, spec.required)}}\` (${
            spec.writable ? 'writable' : 'read only'
          }) ${esc(spec.description ?? '')}`
        ),
        ...data.kinds.filter((kind) =>
          kind.is.join() != kind.name || kind.with.length
        )
          .map((kind) =>
            `- ${kind.name} requires ${kind.is.join(', ')}${
              kind.with.length
                ? ' and also carries ' + kind.with.join(', ')
                : ''
            }. ${esc(kind.description ?? '')}`
          ),
        '## Read rows',
        `GET ${links.query} or ${base}llms.json with a URL-encoded q. Use .component to require it and ?component to include it when present. To look up an eid or an app’s alias, use \`id=ALIAS&?doc&?${
          names.slice(0, 3).join('&?') || 'alias'
        }\`. Replace ALIAS with the full name from the app’s sharing format and select the components you need.`,
        ...queries.map(({ name, url }) => `- [Read ${name} rows](${url})`),
        code(curl.get!),
      ]
      : [],
    ...curl.apply
      ? [
        '## Save rows',
        'Replace the example values before sending. A temporary eid like $new mints a row. The response maps temporary names to eids in aliases. For a persistent name, add alias{name} with a fresh unique value in the format the app uses. Verify the result with a read.',
        code(curl.apply),
      ]
      : [],
    ...curl.command
      ? [
        '## Commands',
        'POST JSON with name and args. Check the JSON guide for argument schemas. Commands can have side effects.',
        ...Object.entries(commands).map((
          [name, { description, inputSchema, readOnly }],
        ) =>
          `- \`${name}(${
            fields(inputSchema.properties, inputSchema.required)
          })\` ${readOnly ? '(read only) ' : ''}${esc(description)}`
        ),
        code(curl.command),
      ]
      : [],
    '',
  ].filter((line) => line != null).join('\n\n')
}

export let appGuide = (guide: Guide, format: AgentFormat): Response => {
  let data = describe(guide)
  let headers = {
    'cache-control': 'private, no-store',
    vary: 'Accept, Authorization, Cookie',
  }
  return format == 'json'
    ? Response.json(data, { headers })
    : new Response(markdown(data), {
      headers: { ...headers, 'content-type': 'text/markdown; charset=utf-8' },
    })
}
