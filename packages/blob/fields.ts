// Which of a tool's inputs are files, read off its schema alone: a command
// line asks this of the tool it runs, and most take none (./files.ts receives
// the ones that do).
type Fields = Record<string, Record<string, unknown>>

/// Object.keys(fileFields({ properties: { a: { file: true }, b: {} } })) -> ['a']
/** The properties of an input schema that take a file. */
export let fileFields = (schema: Record<string, unknown>): Fields =>
  Object.fromEntries(
    Object.entries(schema.properties as Fields ?? {})
      .filter(([, prop]) => prop?.file === true),
  )

/// Object.keys(filesGiven({ properties: { a: { file: true } } }, { b: 1 })) -> []
/// Object.keys(filesGiven({ properties: { a: { file: true } } }, { a: 'x' })) -> ['a']
/** The file properties a call gives a file for, by name or inline (`base64`):
 * a call that gives none needs no blob door. */
export let filesGiven = (
  schema: Record<string, unknown>,
  args: Record<string, unknown>,
): Fields =>
  Object.fromEntries(
    Object.entries(fileFields(schema)).filter(([name, { base64 }]) =>
      args[name] != null || typeof base64 == 'string' && args[base64] != null
    ),
  )

/// Object.keys(fileless({ properties: { a: { file: true }, b: {} } }).properties) -> ['b']
/** An input schema as a server that receives no files lists it: without the
 * file properties a call may leave out. */
export let fileless = <S extends Record<string, unknown>>(schema: S): S => {
  let required = schema.required as string[] | undefined ?? []
  let gone = Object.keys(fileFields(schema)).filter((n) =>
    !required.includes(n)
  )
  return gone.length
    ? {
      ...schema,
      properties: Object.fromEntries(
        Object.entries(schema.properties as Fields)
          .filter(([name]) => !gone.includes(name)),
      ),
    }
    : schema
}
