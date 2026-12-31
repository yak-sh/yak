## Deploying a site built with Vite, Astro, Eleventy or SvelteKit

A site made with Vite, Astro, Eleventy, SvelteKit or any other tool that writes
a folder of files is built in the sandbox
([Sandbox](https://yaks.app/docs/sandbox.md)) and served as built:

1. Write the project into the sandbox, then install and build in one
   `sandbox_shell` command. Keep the project in `/workspace` so its files are
   restored if the sandbox sleeps between calls.
2. Ship the output into a folder of the app, replacing the last build, and ship
   the source beside it, so the next build starts from this one's source:

       sandbox_ship(app, paths: ['site/dist'], into: 'dist', replace: true)
       sandbox_ship(app, paths: ['site/src'], into: 'src')
       sandbox_ship(app, paths: ['site/package.json', 'site/package-lock.json'])

   You can also clone the app from its last release using your yak sign-in. See
   [Files and Uploads](https://yaks.app/docs/files.md#releases-and-reload-notices-for-open-pages).
3. Name the folder the app serves in `wrangler.jsonc`:
   `{"assets": {"directory": "dist"}}`, so `dist/index.html` is the app's front
   page and the source is not served
   ([Files and Uploads](https://yaks.app/docs/files.md)).
4. Run `app_deploy`. Only the pages inside that folder are scanned for scripts
   to compile, and a bundler's output needs no compiling.

The app is served at `/<app>/`, not at the root of its host, so build for that
path:

- **Vite**: `vite build --base=./` makes every URL relative, so the build works
  at any address the app is served or installed at.
- **SvelteKit**: `@sveltejs/adapter-static`, whose URLs are relative already. A
  route is a page like `about.html`, served at `/<app>/about`.
- **Eleventy**: links relative to each page (`../style.css`), or `pathPrefix`
  set to `/<app>/`.
- **Astro**: `base: '/<app>'` in `astro.config.mjs`. Its URLs are absolute, so a
  copy installed at another address, or the app set as a space's front page,
  needs its own build.

A bundler cannot resolve `./api/client.js`, because the platform serves it
beside the app and the project does not contain it, so a bundled script imports
it when it runs, relative to the page's address:

    let { apply, query } = await import(
      /* @vite-ignore */ new URL('api/client.js', document.baseURI).href
    )

---

The full guide: <https://yaks.app/docs.md>
