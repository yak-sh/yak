// File references belong to the client that owns the files. HTTP tools receive
// only ordinary arguments; they never interpret paths on their own host.
import { CallError } from '@yaks/tools/errors'

export type Upload = (path: string) => Promise<string>

type Schema = Record<string, unknown>
export type ReadFile = (path: string) => string | Promise<string>

export let FILES =
  'Set "_files":true to read @/absolute/path as a whole string or on its own line, including in nested strings. Use @@ to escape a file reference or omit "_files" for literal @ text.'

export let fileSchema = <S extends Schema>(schema: S): S => ({
  ...schema,
  properties: {
    ...schema.properties as Schema,
    _files: { type: 'boolean' },
  },
})

let parts = (schema: Schema, root: Schema): Schema[] => {
  let ref = typeof schema.$ref == 'string' && schema.$ref.startsWith('#/')
    ? schema.$ref.slice(2).split('/').reduce<unknown>(
      (node, key) =>
        (node as Schema)?.[key.replace(/~1/g, '/').replace(/~0/g, '~')],
      root,
    )
    : undefined
  return [
    schema,
    ...ref && typeof ref == 'object' ? parts(ref as Schema, root) : [],
    ...['allOf', 'anyOf', 'oneOf'].flatMap((key) =>
      Array.isArray(schema[key])
        ? schema[key].flatMap((s) => parts(s as Schema, root))
        : []
    ),
  ]
}

// A schema with no keyword that narrows it accepts any value, and so does an
// object's undeclared property or an array's undeclared items (JSON Schema's
// default): a graph_apply bundle's components are strings of this kind.
let ANY: Schema = {}
let NARROWING = ['type', '$ref', 'allOf', 'anyOf', 'oneOf', 'enum', 'const']
let open = (s: Schema) => !NARROWING.some((key) => key in s)
let typed = (s: Schema, type: string) =>
  s.type == type || Array.isArray(s.type) && s.type.includes(type)
let within = (child: unknown): Schema[] =>
  child === undefined || child === true
    ? [ANY]
    : child && typeof child == 'object'
    ? [child as Schema]
    : []

/** Binary arguments are expanded only at the boundary that knows the
 * destination. An explicit @path is the only value that reads a local file. */
export let uploads = async (
  args: Schema,
  schema?: Schema,
  upload?: Upload,
): Promise<Schema> => {
  let fields = schema?.properties as Record<string, Schema> | undefined
  let out = { ...args }
  for (let [name, value] of Object.entries(args)) {
    if (fields?.[name]?.file !== true) continue
    let one = (v: unknown) => {
      if (typeof v != 'string' || !v.startsWith('@')) return v
      if (!upload) {
        throw new CallError('file', 'This connection cannot upload files')
      }
      return upload(v.slice(1))
    }
    out[name] = Array.isArray(value)
      ? await Promise.all(value.map(one))
      : await one(value)
  }
  return out
}

let readReference = async (value: string, read: ReadFile): Promise<string> => {
  if (value.startsWith('@@')) return value.slice(1)
  try {
    return await read(value.slice(1))
  } catch (err) {
    throw new CallError(
      'file',
      `Cannot read ${value}: ${(err as Error).message}`,
    )
  }
}

let expandText = async (value: string, read: ReadFile): Promise<string> => {
  if (!/[\r\n]/.test(value)) {
    return value.startsWith('@') ? await readReference(value, read) : value
  }
  let reference = /^@@?\/\S*$/gm
  let files = await Promise.all(
    (value.match(reference) ?? []).map((ref) => readReference(ref, read)),
  )
  let next = 0
  return value.replace(reference, () => files[next++])
}

let expanded = async (
  value: unknown,
  schemas: Schema[],
  root: Schema,
  read: ReadFile,
): Promise<unknown> => {
  let shapes = schemas.flatMap((s) => parts(s, root))
  if (shapes.some((s) => s.file === true)) return value
  if (typeof value == 'string') {
    return shapes.some((s) => open(s) || typed(s, 'string'))
      ? await expandText(value, read)
      : value
  }
  if (Array.isArray(value)) {
    let items = shapes.flatMap((s) =>
      open(s) || typed(s, 'array') ? within(s.items) : []
    )
    return await Promise.all(value.map((v) => expanded(v, items, root, read)))
  }
  if (value && typeof value == 'object') {
    return Object.fromEntries(
      await Promise.all(
        Object.entries(value).map(async ([key, v]) => {
          let children = shapes.flatMap((s) =>
            open(s) || typed(s, 'object') || s.properties
              ? within(
                (s.properties as Schema)?.[key] ?? s.additionalProperties,
              )
              : []
          )
          return [key, await expanded(v, children, root, read)]
        }),
      ),
    )
  }
  return value
}

export let fileArgs = async (
  args: Record<string, unknown>,
  schema: Schema,
  read: ReadFile,
  upload?: Upload,
): Promise<Record<string, unknown>> => {
  if (!('_files' in args || '$files' in args)) return args
  // Keep calls made from the previously published schema working.
  let { _files, $files, ...input } = args
  let files = _files ?? $files
  if (typeof files != 'boolean') {
    throw new CallError('file', '_files wants true or false')
  }
  if (!files) return input
  let values = await expanded(input, [schema], schema, read) as Schema
  return upload ? await uploads(values, schema, upload) : values
}
