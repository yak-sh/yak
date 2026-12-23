// Email Routing's door in memory (not part of the published package).
import type { Inbound } from './receive.ts'

/**
 * The runtime's local email door (`/cdn-cgi/handler/email`), as `wrangler dev`
 * answers it: the envelope off the query string and the letter as the body,
 * handed to the Worker's `email()` as a message. 200 when it was taken, 400
 * carrying the reason when it was refused (`setReject`).
 */
export let emailed = async <E>(
  req: Request,
  email: (
    m: Inbound & { setReject(reason: string): void },
    env: E,
  ) => Promise<void>,
  env: E,
): Promise<Response> => {
  let url = new URL(req.url)
  let raw = await req.text()
  let head = new Map<string, string>()
  let lines = raw.split(/\r?\n\r?\n/, 1)[0].replace(/\r?\n[ \t]+/g, ' ')
  for (let line of lines.split(/\r?\n/)) {
    let at = line.indexOf(':')
    if (at > 0) {
      head.set(
        line.slice(0, at).trim().toLowerCase(),
        line.slice(at + 1).trim(),
      )
    }
  }
  let refused = ''
  await email({
    from: url.searchParams.get('from') ?? '',
    to: url.searchParams.get('to') ?? '',
    headers: { get: (name) => head.get(name.toLowerCase()) ?? null },
    raw: new Response(raw).body!,
    setReject: (why) => void (refused = why),
  }, env)
  return refused
    ? new Response(refused, { status: 400 })
    : new Response('Worker successfully processed email')
}
