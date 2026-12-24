let TARGET = new Set([
  'space',
  'app',
  'draft',
  'op',
  'allow_missing',
  'submission',
])

let FIELDS = {
  list: [] as string[],
  read: ['path', 'paths', 'encoding', 'offset'],
  write: ['path', 'content', 'base64', 'files', 'drafts'],
  patch: ['path', 'find', 'replace', 'all', 'edits'],
}

let OP_FIELDS = new Set([...Object.values(FIELDS).flat(), 'url', 'sha', 'at'])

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
  // Existing writes can carry release metadata from a shared argument object.
  // Only fields that select or configure another operation conflict with a write.
  let fits = fields.every((field) =>
    FIELDS[op].includes(field) || op == 'write' && !OP_FIELDS.has(field)
  )
  return fits ? op : ''
}

/** File operations that need a writer. */
export let writesFiles = (op: unknown): boolean =>
  ['write', 'patch', 'fetch', 'delete', 'restore', 'discard', 'describe']
    .includes(String(op))
