## Limitations

- **No writing into an app from another site's page.** No API key, and no
  endpoint that accepts a cross-origin write from a browser. The bookmarklet is
  the mechanism.
- **No browser extension.** An app is pages and a worker; there is nothing that
  packages one.
- **No headless browser.** The worker fetches HTML. A page that draws itself
  entirely in JavaScript arrives empty, and the meta tags are all you get.

---

Related pages: worker routes, `env.STORE` and the limits are in Backend Code
(<https://yaks.app/docs/code.md>); declaring `recipe` and `source` is in
Components and vocab.json (<https://yaks.app/docs/components.md>); the blob
endpoint and pictures are in Files and Uploads
(<https://yaks.app/docs/files.md>); the query syntax, including quoting an
address, is in Query Syntax (<https://yaks.app/docs/querying.md>). The whole
guide: <https://yaks.app/docs.md>.
