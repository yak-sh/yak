let TARGET = new Set(['space', 'app', 'draft', 'op', 'allow_missing'])

let FIELDS = {
  list: [] as string[],
  read: ['path', 'paths', 'encoding', 'offset'],
  write: ['path', 'content', 'base64', 'files', 'drafts'],
  patch: ['path', 'find', 'replace', 'all', 'edits'],
}

/** Infer the file operation from its arguments. Other operations need an
 * explicit op, as do calls carrying fields from conflicting operations. */
export let fileOperation = (args: Record<string, unknown>): string => {
  if (args.op != null) return String(args.op)
  let fields = Object.keys(args).filter((key) => !TARGET.has(key))
  let has = (...keys: string[]) => keys.some((key) => args[key] != null)
  let op: keyof typeof FIELDS = has('edits', 'find', 'replace', 'all')
    ? 'patch'
    : has('content', 'base64') ||
        [args.files, args.drafts].some((v) => Array.isArray(v) && v.length)
    ? 'write'
    : has('path', 'paths')
    ? 'read'
    : 'list'
  return fields.every((field) => FIELDS[op].includes(field)) ? op : ''
}
