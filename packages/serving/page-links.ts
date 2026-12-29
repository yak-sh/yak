import { cleanPageHref } from '@yaks/client/router'
import { cleanSitemap, pageAlias, sitemapPath } from './files.ts'
import { decoded, rootOf, type Serving } from '@yaks/platform/file-rules'
import { baseOf, hasBase } from './woven.ts'
import { esc } from '@yaks/html/escape'

type Element = {
  getAttribute(name: string): string | null
  setAttribute(name: string, value: string): void
  after(content: string, options: { html: boolean }): void
}
export type LinkRewriter = {
  on(
    selector: string,
    handlers: { element: (el: Element) => void },
  ): LinkRewriter
  transform(response: Response): Response
}

export type LinkChange = { path: string; content: string; count: number }
export type SkippedLink = { path: string; href: string; reason: string }
export type LinkPlan = { changes: LinkChange[]; skipped: SkippedLink[] }

// Addresses assigned to a link or to the browser's location. File fetches,
// imports and computed strings are left as written.
let scripted = (source: string, link: (href: string) => string): string =>
  source.replace(
    /(\bhref\s*[:=]\s*|\.setAttribute\(\s*['"]href['"]\s*,\s*|\blocation\.(?:assign|replace)\(\s*(?:\w+\(\s*)?)(["'`])([^"'`\\\n]*\.html(?:[?#][^"'`\\\n]*)?)\2/gi,
    (all, before, quote, href) =>
      href.includes('${') ? all : before + quote + link(href) + quote,
  )

/** Rewrite links whose legacy targets belong to this app's live file tree. */
export let pageLinks = async (
  paths: string[],
  config: Serving,
  mounts: string[],
  rooted: boolean,
  read: (path: string) => Promise<string | null>,
  rewrite: () => LinkRewriter,
  decodeHTML: (text: string) => string,
): Promise<LinkPlan> => {
  let html = /\.html$/i
  let root = rootOf('', config).slice(1)
  let prefix = root ? `${root}/` : ''
  let kept = new Set(paths)
  let addresses = mounts.map((href) => new URL(href))
  let changes: LinkChange[] = []
  let skipped: SkippedLink[] = []
  for (let path of paths) {
    let code = /\.(?:[cm]?js|[cm]?ts|jsx|tsx)$/i.test(path)
    let sitemap = sitemapPath(path)
    if (!sitemap && !html.test(path) && !code) continue
    let source = await read(path)
    if (!source || !/\.html/i.test(source)) continue
    let rel = path.startsWith(prefix) ? path.slice(prefix.length) : path
    let base = new URL(baseOf(mounts[0], rel, rooted || code))
    if (!code && hasBase(source)) {
      let href: string | null = null
      await rewrite().on('base[href]', {
        element: (el) => href ??= el.getAttribute('href'),
      }).transform(new Response(source)).text()
      base = URL.parse(decodeHTML(href ?? ''), base) ?? base
    }
    let count = 0
    let seen = new Set<string>()
    let skip = (href: string, reason: string) => {
      if (!seen.has(href)) skipped.push({ path, href, reason })
      seen.add(href)
      return href
    }
    let link = (href: string, download = false) => {
      let clean = cleanPageHref(href)
      if (clean == href) return href
      let url = URL.parse(href, base)
      let mounts = url &&
        addresses.filter((mount) =>
          url.origin == mount.origin &&
          url.pathname.startsWith(mount.pathname)
        )
      if (!url || !mounts?.length) return skip(href, 'outside this app')
      let own = mounts.map((mount) =>
        decoded('/' + url.pathname.slice(mount.pathname.length))
      )
        .find((p) => p && kept.has(prefix + p.slice(1)))
      if (!own) return skip(href, 'no HTML page at the target')
      if (download) return skip(href, 'download')
      let next = pageAlias(own, config.assets)
      if (!next) return skip(href, 'filename kept by app settings or page type')
      if (kept.has(prefix + next.slice(1))) {
        return skip(href, 'clean address already names a file')
      }
      count++
      return clean
    }
    let attr = (name: string) => ({
      element: (el: Element) => {
        let href = decodeHTML(el.getAttribute(name)!).trim()
        let clean = link(href, el.getAttribute('download') != null)
        if (clean != href) el.setAttribute(name, esc(clean))
      },
    })
    let content = sitemap
      ? cleanSitemap(source, link)
      : code
      ? scripted(source, link)
      : await rewrite()
        .on('a[href],area[href],link[href]', attr('href'))
        .on('meta[property="og:url"][content]', attr('content'))
        .transform(
          new Response(source.replace(
            /(<script(?:\s[^>]*?)?>)([\s\S]*?)(<\/script\s*>)/gi,
            (_, start, body, end) => start + scripted(body, link) + end,
          )),
        ).text()
    if (count) changes.push({ path, content, count })
  }
  return { changes, skipped }
}
