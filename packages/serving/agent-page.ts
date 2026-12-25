import { esc } from '@yaks/html/escape'
import { decoded, page } from '@yaks/platform/file-rules'

export type AgentFormat = 'markdown' | 'json'

export let MARKDOWN_GUIDE: string = 'llms.txt'

let guide = (path: string): AgentFormat | null =>
  path == '/' + MARKDOWN_GUIDE
    ? 'markdown'
    : path == '/llms.json'
    ? 'json'
    : null

export let companion = (path: string): boolean => guide(path) != null

// Leave ordinary browser navigation and */* alone. For explicit offers use
// the request's order to break ties between HTML, Markdown and JSON.
let preferred = (accept: string): AgentFormat | null => {
  let best = 0, format: AgentFormat | null = null
  for (let offer of accept.toLowerCase().split(',')) {
    let [type, ...params] = offer.trim().split(/\s*;\s*/)
    if (!['text/html', 'text/markdown', 'application/json'].includes(type)) {
      continue
    }
    let weight = params.find((p) => p.startsWith('q='))
    let q = weight ? Number(weight.slice(2)) : 1
    if (q > best && q <= 1) {
      best = q
      format = type == 'text/html'
        ? null
        : type == 'text/markdown'
        ? 'markdown'
        : 'json'
    }
  }
  return format
}

/** The requested representation under an app's mount. */
export let agentPage = (req: Request, path: string): AgentFormat | null => {
  if (req.method != 'GET' && req.method != 'HEAD') return null
  let format = guide(path)
  if (format) return format
  let accept = req.headers.get('accept')
  if (
    !accept || !/text\/markdown|application\/json/i.test(accept) ||
    /^\/(?:api|_web)(?:\/|$)/.test(path) || !page(decoded(path) ?? path) ||
    !['', 'document', 'iframe'].includes(
      req.headers.get('sec-fetch-dest') ?? '',
    )
  ) return null
  return preferred(accept)
}

/** The public mount, even when the base carries a sandboxed page's token. */
export let agentLinks = (at: string): {
  head: string
  body: string
} => {
  let root = esc(at.replace(/\/~[^/]+\/$/, '/'))
  let markdown = root + MARKDOWN_GUIDE + '?guide=1'
  let json = root + 'llms.json?guide=1'
  return {
    head: `<link rel="alternate" type="text/markdown" href="${markdown}">` +
      `<link rel="alternate" type="application/json" href="${json}">`,
    body: `<noscript><a href="${markdown}">Agent guide and API</a></noscript>`,
  }
}
