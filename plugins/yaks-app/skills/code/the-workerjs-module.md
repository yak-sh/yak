## The `worker.js` module

`worker.js` sits beside `index.html`, among the app's files. It is a plain ES
module with a default export, and it runs as written:

    export default {
      async fetch(req, env, ctx) {
        return new Response('hello')
      },
    }

`req` is the visitor's request, `env` holds the bindings for the app's store and
files and every key the person has connected, and `ctx` is the runtime's context
object. A worker in plain JavaScript is uploaded unchanged at `app_deploy` and
runs unchanged. One written in TypeScript (`worker.ts`), or one that imports an
npm package, is compiled at `app_deploy` first; see
[TypeScript and npm packages](typescript-and-npm-packages.md#typescript-and-npm-packages).

To use a different server output, put `wrangler.jsonc` (or `wrangler.json`) at
the app root with `{"main":"dist/server.mjs"}`. `main` is the app-relative
server source path, defaulting to `worker.js`, or `worker.ts` when the app has
no `worker.js`; directories and a leading `./` are allowed. Deploy follows that
source's relative imports. The platform's upload wrapper uses an internal script
name the app never configures. The server source is not served publicly.

### Multiple modules and WebAssembly

`worker.js` may import the files beside it, and the deploy uploads every module
it imports and every module those import. Nothing else is uploaded with it: the
app's page scripts are still served as page scripts.

This is also how a worker compiled from another language runs on yaks.app. An
imported `.wasm` file is a compiled `WebAssembly.Module`; instantiate it once at
the top level, not per request:

    import wasm from './add.wasm'

    let { exports } = new WebAssembly.Instance(wasm, {})

    export default {
      fetch: () => new Response(String(exports.add(2, 3))),
    }

A `.wasm` file is binary, not text, so write it with `base64` instead of
`content`:

    app_files(app, files: [{path: 'add.wasm', base64: '<the bytes>'}])
