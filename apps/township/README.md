# township

A website for a township: meetings with their minutes, notices, documents with
search inside them, officials, a calendar and pages of its own. `worker.js`
draws every page on the server from the store's rows through `site.js`, so the
site reads with no script.

`site.js`, `styles.css`, `worker.js` and `vocab.json` are shared by every
township. One township's own are its rows, first the `site` row (name, address,
picture, mark, the hall's place on the map), and `theme.css`, which sets its
colors and name plate over `styles.css`. A new township starts from this
directory with its own `theme.css` and pictures.

`site.preview` marks a site its township has not adopted: every page says so and
names the township's own site (`site.official`), pages are sent `noindex` and
uncached, and the worker answers only the space's members.

It began as Nottawa Township's app (`nottawatownship/township`, published as
`township-website`); this copy has Nottawa's name, mark, map and colors taken
out of the shared files. The copy here is released to
`shermantownship/township`:

```sh
yak admin push apps/township --space shermantownship --app township --as jeff --message "<what changed>"
```
