// The compiler's shelf (@yaks/esbuild/shelf), over R2: what one container
// fetched and built, kept for the next. The container reaches it at a name the
// Compiler object intercepts (packages/esbuild/container.ts `SHELF`), so it
// holds no binding and no secret; this door keeps it to the shelf's own keys,
// a registry release's (`npm/`) or a compiler release's builds (`builds/`).
// What is on it is checked by the compiler before it is used.

/** The part of an R2 bucket the shelf uses. */
export type Bucket = {
  get(key: string): Promise<{ body: ReadableStream } | null>
  put(key: string, value: ArrayBuffer): Promise<unknown>
}

let KEY =
  /^(?:npm\/(?:release|tarball)|builds\/[0-9a-f]{16}\/(?:groups|analysis))\/[0-9a-f]{64}$/

/** GET a key for its bytes, 404 when there are none; PUT to keep them. */
export let shelving = (bucket: Bucket) => async (req: Request) => {
  let key = new URL(req.url).pathname.slice(1)
  if (!KEY.test(key)) {
    await req.body?.cancel()
    return new Response(`no shelf keeps ${key}`, { status: 400 })
  }
  if (req.method == 'GET') {
    let kept = await bucket.get(key)
    return kept ? new Response(kept.body) : new Response(null, { status: 404 })
  }
  if (req.method == 'PUT') {
    await bucket.put(key, await req.arrayBuffer())
    return new Response(null, { status: 204 })
  }
  await req.body?.cancel()
  return new Response('GET or PUT a key', { status: 405 })
}
