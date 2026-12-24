// The guide's text as the serving kernel has it. A host's guide text is
// compiled into its own bundle, and a host takes a deploy's code up to half an
// hour late (object-hosts.ts), while its private ASSETS binding reaches the
// kernel serving now.

type Door = { fetch: (req: Request) => Promise<Response> }
let PATH = '/_guide-text'

/** The kernel's side, mounted only on its private ObjectAssets binding: the
 * text `read` has for the path asked, or a 404. */
export let guideDoor = (
  req: Request,
  read: (path: string) => Promise<string | undefined>,
): Promise<Response> | undefined => {
  let { pathname } = new URL(req.url)
  if (req.method != 'POST' || !pathname.startsWith(PATH + '/')) return
  return read(pathname.slice(PATH.length)).then((text) =>
    text == undefined ? new Response(null, { status: 404 }) : new Response(text)
  )
}

/** The serving kernel's text at `path`, or undefined where `door` is not the
 * kernel's (the kernel's own assets, or one that predates the door) or the
 * kernel has no such page. */
export let servingText = async (
  door: Door,
  path: string,
): Promise<string | undefined> => {
  let res = await door.fetch(
    new Request('https://kernel' + PATH + path, { method: 'POST' }),
  )
  if (res.ok) return await res.text()
  await res.body?.cancel()
  if (res.status != 404 && res.status != 405) {
    throw new Error(`the kernel's guide text returned ${res.status}`)
  }
}
