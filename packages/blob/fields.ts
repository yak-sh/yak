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
