---
name: code
description: "Backend Code (yaks.app). Backend code for an app: worker.js, the server module that answers an app's requests before its static files. Which routes it receives (a 404 falls through to the files, /api/ is reserved, assets.run_worker_first declares them), what env holds (STORE, APP, FILES, the keys the person connected, and wrangler.jsonc bindings such as D1, R2, Vectorize, vpc_services and ai), API keys through sentinels and ./api/fetch, the request headers (x-yak-person, x-yak-role, x-yak-passes, x-yak-app, x-yak-mount), CPU and subrequest limits, error handling, and example workers (webhook, paid API, RSVP). TypeScript and npm packages: package.json, the package-lock.json app_deploy pins, and what the compile refuses. The platform's @yaks packages, named \"platform\", whose components the app's store also keeps. Shell jobs: a native command, such as a compiler, run for each row a builder matches. Workflow rules, recorded calls, scanned images read into rows. Deploying a Vite, Astro, Eleventy or SvelteKit site."
---

# Backend Code

An app serves only its files until it has a `worker.js`, the app's backend code.
This page covers that file: which requests reach it, what `env` holds, the
request headers that identify the visitor, the limits it runs under, and three
complete example workers. It also covers TypeScript and npm packages, for a
worker and for the scripts a page loads.

Write the files with `app_files`, then call `app_preview` at phone and desktop
widths before `app_deploy`. The connector returns the screenshot, console and
page errors from a browser on Cloudflare; there is no local checkout or browser
to prepare. The draft worker writes on the draft's own branch of the app's rows.
See
[draft previews](https://yaks.app/docs/files.md#checking-a-draft-with-apppreview)
for the private URL, examples and limits.

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [JavaScript and TypeScript Scripts](javascript-and-typescript-scripts.md)
- [A REPL](a-repl.md)
- [App Tests](app-tests.md): Testing roles, the worker and incoming email; Tests
  on every deploy
- [When an app needs a worker](when-an-app-needs-a-worker.md)
- [The worker.js module](the-workerjs-module.md): Multiple modules and
  WebAssembly
- [TypeScript and npm packages](typescript-and-npm-packages.md)
- [The platform's @yaks/ packages](the-platforms-yaks-packages.md)
- [Fall-through to the app's files on 404](fall-through-to-the-apps-files-on-404.md)
- [Request paths and the reserved /api/ routes](request-paths-and-the-reserved-api-routes.md)
- [env.STORE: the app's graph, with the visitor's permissions](envstore-the-apps-graph-with-the-visitors-permissions.md)
- [env.APP: the app's graph, with the app's own permissions](envapp-the-apps-graph-with-the-apps-own-permissions.md):
  Example: an RSVP site with invitation codes
- [env.FILES: the app's own files](envfiles-the-apps-own-files.md)
- [Other env bindings and wrangler.jsonc](other-env-bindings-and-wranglerjsonc.md):
  Payments without a Stripe key
- [Request headers that identify the visitor](request-headers-that-identify-the-visitor.md)
- [API keys and connections](api-keys-and-connections.md): A service that takes
  more than one key; Instructions for getting a key; Hearing and answering on a
  chat connection; The integration directory
- [API keys and connections (part 2)](api-keys-and-connections-part-2.md): Using
  a key from a page; Using a key from a worker; Per-person connections (each:
  true); Connections in installed copies
- [App services](app-services.md)
- [Handling each text, email or webhook with the app's own code](handling-each-text-email-or-webhook-with-the-apps-own-code.md):
  A workflow of several steps; Each of them, or all of them at once; A step the
  person takes; A step the person's own agent takes
- [Shell jobs](shell-jobs.md): Input and output files; Example: compiling Elm;
  Results and failures; Setup and retained files; Permissions, network and
  compute time
- [Workflow rules and calls](workflow-rules-and-calls.md)
- [Document Processing Workflows](document-processing-workflows.md): Vocabulary
  and workflow; Read the stored image in the worker; Upload and review on the
  page
- [CPU and subrequest limits](cpu-and-subrequest-limits.md)
- [Error handling](error-handling.md)
- [Example workers](example-workers.md)
- [Deploying a worker](deploying-a-worker.md)
- [Deploying a site built with Vite, Astro, Eleventy or SvelteKit](deploying-a-site-built-with-vite-astro-eleventy-or-sveltekit.md)
