## Copying files into an app with `sandbox_ship`

Ship code and interface assets into the draft. Put photos, PDFs, archives and
other source data into
[uploads at `./api/blob`](../files/http-endpoints-for-uploads-apiblob.md#http-endpoints-for-uploads-apiblob).
Store structured records as app rows and save blob eids for their original
files.

`sandbox_ship` keeps a folder's structure. Name a file, a folder or a glob in
the sandbox. A folder copies every file inside it, so a site built into `dist/`
lands where its pages expect its files:

    sandbox_ship(app, paths: ['dist'])
      dist/index.html        → index.html
      dist/about/index.html  → about/index.html
      dist/_astro/app.js     → _astro/app.js

A file, or each file a glob matched, is copied under its own name, relative to
the folder its matches share, so `pkg/*.wasm` lands beside `index.html` and
`dist/*` lands the same way `dist` does. `into: 'dist'` puts everything shipped
under that folder of the app instead of its root. Two different files that would
land on the same path are refused. `replace: true`, with `into`, makes that
folder contain exactly what this call ships: each file an earlier call left
there is deleted, and kept in its history like any other delete.

Files over 32 MiB go to the app's blob storage. The result names each file and
its `/api/blob` URL, which is available without `app_deploy`. `replace` applies
to the draft's files.
