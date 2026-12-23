// A body read once, and no further than the protocol's limit.
export let MAX: number = 4 * 1024 * 1024
export let bounded = async (
  request: Request,
): Promise<
  { tooLarge: true; text?: never } | { text: string; tooLarge?: never }
> => {
  let length = Number(request.headers.get('content-length'))
  if (length > MAX) return { tooLarge: true as const }
  let reader = request.body?.getReader()
  let parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    if (!reader) break
    let { done, value } = await reader.read()
    if (done || !value) break
    size += value.byteLength
    if (size > MAX) {
      await reader.cancel()
      return { tooLarge: true as const }
    }
    parts.push(value)
  }
  let bytes = new Uint8Array(size)
  let at = 0
  for (let part of parts) bytes.set(part, at), at += part.byteLength
  return { text: new TextDecoder().decode(bytes) }
}
