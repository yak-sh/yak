// What a person gives to connect a pasted-key integration, apart from the
// integrations themselves, so a page drawing the box a key is pasted in
// (./form.ts) loads none of their seed data.

/** One thing a person gives to connect a pasted-key integration: what an app
 * reads it by, what the page asks for it by, whether it is typed in the open,
 * as a username or a region is, and what it looks like. */
export type Field = {
  name: string
  label: string
  shown?: boolean
  example?: string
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
