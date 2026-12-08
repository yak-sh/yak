// An extension build arrives as a ZIP of its unpacked files. The connector
// writes them into the run's own profile, so the build ends with the run.
export let MAX_EXTENSION = 32 * 1024 * 1024

export type ExtensionFile = { path: string; data: Uint8Array }

let invalid = () => new Error('The extension build is not a usable ZIP')

let inflated = async (data: Uint8Array) =>
  new Uint8Array(
    await new Response(
      new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(
        new DecompressionStream('deflate-raw'),
      ),
    ).arrayBuffer(),
  )

/** The files of the extension in a ZIP, relative to the folder holding its
 * manifest.json, which may be the ZIP's root or one folder inside it. */
export let extensionFiles = async (
  zip: Uint8Array,
): Promise<ExtensionFile[]> => {
  let view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  let end = zip.length - 22
  while (end >= 0 && view.getUint32(end, true) != 0x06054b50) end--
  if (end < 0) throw invalid()
  let count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  let entries: { name: string; method: number; size: number; at: number }[] = []
  let decode = new TextDecoder()
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) != 0x02014b50) throw invalid()
    let length = view.getUint16(at + 28, true)
    let name = decode.decode(zip.subarray(at + 46, at + 46 + length))
    entries.push({
      name,
      method: view.getUint16(at + 10, true),
      size: view.getUint32(at + 20, true),
      at: view.getUint32(at + 42, true),
    })
    at += 46 + length + view.getUint16(at + 30, true) +
      view.getUint16(at + 32, true)
  }
  let manifest = entries.map(({ name }) => name)
    .filter((name) => /^(?:[^/]+\/)?manifest\.json$/.test(name))
    .sort((a, b) => a.length - b.length)[0]
  if (manifest == null) throw invalid()
  let root = manifest.slice(0, -'manifest.json'.length)
  let files: ExtensionFile[] = []
  let total = 0
  for (let { name, method, size, at } of entries) {
    if (!name.startsWith(root) || name.endsWith('/')) continue
    let path = name.slice(root.length)
    if (path.split('/').some((part) => !part || part == '.' || part == '..')) {
      throw invalid()
    }
    if (view.getUint32(at, true) != 0x04034b50) throw invalid()
    let start = at + 30 + view.getUint16(at + 26, true) +
      view.getUint16(at + 28, true)
    let raw = zip.subarray(start, start + size)
    let data = method == 0 ? raw : method == 8 ? await inflated(raw) : undefined
    if (!data) throw invalid()
    total += data.length
    if (total > MAX_EXTENSION) throw invalid()
    files.push({ path, data })
  }
  return files
}
