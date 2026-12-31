## TypeScript and npm packages

A worker, and the scripts a page loads, may be written in TypeScript and may
import npm packages. List each package in a `package.json` beside `index.html`,
as npm does:

    {"dependencies": {"three": "^0.180.0", "hono": "^4"}}

`app_deploy` compiles the files that need it, with esbuild:

- The worker, when it is `worker.ts` or imports a package: compiled into one
  module and uploaded in place of its source. A `.wasm` or `.txt` it imports is
  uploaded beside it, as above.
- Each `<script type="module" src="…">` a page loads, when it is TypeScript or
  imports a package `package.json` names: compiled into one script, served as
  JavaScript at the script's own address. `<script type="module" src="main.ts">`
  works as written, and `app_files` still reads back the source you wrote.

A page script that is compiled:

    import * as THREE from 'three'
    import { subscribe } from './api/client.js'

    let scene: THREE.Scene = new THREE.Scene()

The first deploy writes `package-lock.json` beside `package.json`, with the
version of every package it installed. Every later deploy installs exactly
those, so a redeploy or a rollback builds the same code; change a range in
`package.json` and the next deploy updates the lock to match. One version of
each package is installed; there is no nested dependency tree.

A failed compile refuses the deploy with the compiler's error lines
(`main.ts:3:9: Expected ";" but found "number"`) and changes nothing: the last
release keeps serving. The seconds a compile takes count against the space's
compute time, together with the sandbox's.

- Types are stripped, not checked.
- Import a file by its own extension or by none: `./util.ts` or `./util`. An
  import of `./util.js` that means `util.ts` is refused with an error saying so.
- A compiled script is updated only at `app_deploy`; until then its address
  serves the last compiled version.
- A package a page imports that `package.json` does not name is left for the
  browser to load, through the page's import map; the deploy reports it when the
  import map does not name it either.
- A page script that imports an `@yaks/` path the package does not offer to
  browsers refuses the deploy. The error names the file, the import and the
  paths the package does offer. An import in a comment, or of types alone, is
  not checked.
- CSS a script imports is dropped: link it from the page.
- A file imported `with { type: 'text' }` is compiled in as its text:
  `import sheet from './look.css' with { type: 'text' }` gives a worker its
  stylesheet as a string, with no `env.FILES` read to answer it.
- `./api/client.js` is not bundled. The browser imports it relative to the
  compiled script's own address, so import it from a file beside the page's
  script.
- Declaring `react` selects the React JSX runtime for `.jsx` and `.tsx` files.
  An app that declares `preact` without `react` uses Preact's JSX runtime. If
  neither is declared, JSX uses `React.createElement` by default, and a
  `/** @jsx h */` pragma can name another factory.
