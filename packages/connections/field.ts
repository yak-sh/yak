// What a person gives to connect a pasted-key integration, apart from the
// integrations themselves, so a page drawing the box a key is pasted in
// (./form.ts) loads none of their seed data.

/** One thing a person gives to connect a pasted-key integration: what an app
 * reads it by, what the page asks for it by, whether it is typed in the open,
 * as a username or a region is, what it looks like, the request header it is
 * sent in, and the name of the file it comes in. A `{field}` in that name is
 * another field the file's name says: Apple's `AuthKey_{key_id}.p8`. */
export type Field = {
  name: string
  label: string
  shown?: boolean
  example?: string
  header?: string
  file?: string
}

/** The one field of an integration that declares none: its key. */
export let KEY: Field = { name: 'key', label: 'Key' }

/** The field names shared by site sign-ins and their vault credentials. */
export let loginFields = (fields: Field[]): boolean =>
  fields.length == 2 && fields.some((f) => f.name == 'username') &&
  fields.some((f) => f.name == 'password')

/** What a person gives to connect a pasted-key integration, in the order the
 * page asks for it: the fields it declares, or its one key, shaped as the
 * integration says. */
export let fieldsOf = (
  i?: { fields?: Field[]; example?: string; secret_label?: string },
): Field[] =>
  i?.fields?.length ? i.fields : [{
    ...KEY,
    ...i?.secret_label ? { label: i.secret_label } : {},
    ...i?.example ? { example: i.example } : {},
  }]

/** The names an app's code reads a connection by, by field name: its
 * binding, for one key or a sign-in, or for several fields the binding and
 * each field's name in capitals, `S3_ACCESS_KEY_ID`. */
export let namesOf = (
  binding: string,
  fields: string[],
): Record<string, string> =>
  fields.length == 1 ? { [fields[0]]: binding } : Object.fromEntries(
    fields.map((f) => [f, `${binding}_${f.toUpperCase()}`]),
  )

/** The values a credential is kept as, by field name: one field is kept as the
 * value itself, several as a JSON object. None where it is kept otherwise,
 * saying nothing of what it is. */
export let valuesOf = (
  fields: Field[],
  raw: string | undefined,
): Record<string, string> | undefined => {
  if (!raw) return undefined
  if (fields.length == 1) return { [fields[0].name]: raw }
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

/** Whether a request can carry a credential of these fields: one goes as a
 * bearer, and several only where they name their headers. */
export let sendable = (fields: Field[]): boolean =>
  fields.length == 1 || fields.some((f) => f.header)

/**
 * Where a credential goes on a request: each field that names a `header` in
 * that header, as it is, else the one field there is as a bearer. None where a
 * value is missing, or where several fields name no header.
 *
 * ```ts
 * import { headersOf, KEY } from './field.ts'
 * import { equal } from '@yaks/testing'
 *
 * equal(headersOf([KEY], { key: 'k' }), { authorization: 'Bearer k' })
 * let pair = [
 *   { name: 'id', label: 'ID', header: 'x-id' },
 *   { name: 'secret', label: 'Secret', header: 'x-secret' },
 *   { name: 'region', label: 'Region' },
 * ]
 * equal(headersOf(pair, { id: 'a', secret: 'b', region: 'c' }), {
 *   'x-id': 'a',
 *   'x-secret': 'b',
 * })
 * equal(headersOf(pair, { id: 'a' }), undefined)
 * ```
 */
export let headersOf = (
  fields: Field[],
  values: Record<string, string> = {},
): Record<string, string> | undefined => {
  if (!sendable(fields)) return undefined
  let named = fields.filter((f) => f.header)
  if (!named.length) {
    let key = values[fields[0].name]
    return key ? { authorization: `Bearer ${key}` } : undefined
  }
  return named.every((f) => values[f.name])
    ? Object.fromEntries(named.map((f) => [f.header!, values[f.name]]))
    : undefined
}
