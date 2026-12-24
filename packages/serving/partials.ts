/** HTML shared by the pages of one app. */

export type ReadPartial = (path: string) => Promise<string | null>

type Rewriter = {
  on(selector: string, handlers: {
    element(el: {
      getAttribute(name: string): string | null
      replace(html: string, options: { html: true }): void
    }): Promise<void>
  }): Rewriter
  transform(page: Response): Response
}

declare let HTMLRewriter: { new (): Rewriter }

/** Replace each include with the named fragment. The next page transform
 * sees its markup just as if the page had supplied it. */
export let included = (page: Response, read: ReadPartial): Response => {
  let headers = new Headers(page.headers)
  headers.delete('content-length')
  headers.delete('etag')
  return new HTMLRewriter().on('template[data-include]', {
    async element(el) {
      let name = el.getAttribute('data-include') ?? ''
      if (!/^[a-zA-Z0-9_-]+$/.test(name)) return
      let html = await read(`_partials/${name}.html`)
      if (html != null) el.replace(html, { html: true })
    },
  }).transform(
    new Response(page.body, {
      status: page.status,
      statusText: page.statusText,
      headers,
    }),
  )
}
