// What an app's test run reaches, stood up in Deno: the compiler bundling
// with esbuild as yak-esbuild does, and an evaluator running each file's
// program in this process (trusted fixture code only). `asks` counts the
// compiles; `runs` the Workers.
import type { Evaluate } from '@yaks/code-mode'
import { compile } from '@yaks/esbuild/compile'
import { compiler } from '../esbuild/testing.ts'

let url = (source: string) =>
  'data:text/javascript,' + encodeURIComponent(source)

export let testing = () => {
  let seen = { asks: [] as string[], runs: 0 }
  let ESBUILD = compiler(async (req) => {
    let { ask, catalog } = await req.json()
    seen.asks.push(ask.worker?.entry ?? '')
    // The starter names platform packages its tests never import, which
    // this compiler's empty catalog does not hold.
    delete ask.files['package.json']
    return Response.json(await compile(ask, catalog))
  })
  let CODE_MODE: Evaluate = async (modules, bridge) => {
    seen.runs++
    // The hosted evaluator holds the run's budget through `prepare`.
    await bridge.prepare(() => Promise.resolve())
    // Each file's globals are its own Worker's: kept on a fresh object the
    // program is handed in place of `globalThis`.
    let key = `app test ${crypto.randomUUID()}`
    let self = {} as Record<string, unknown>
    ;(globalThis as Record<string, unknown>)[key] = self
    try {
      let own = `self[${JSON.stringify(key)}]`
      // The bundle's files read `test`, `Deno` and `store` as globals.
      let tests = url(
        `const Deno = { test: (...a) => ${own}.test(...a) };\n` +
          `const test = Deno.test;\n` + modules['tests.js'],
      )
      let source = modules['script.js']
        .replace(
          "import { WorkerEntrypoint } from 'cloudflare:workers';",
          `class WorkerEntrypoint {}\nconst globalThis = ${own};`,
        )
        .replace('"./tests.js"', JSON.stringify(tests))
        .replace(
          '"./worker.js"',
          () =>
            JSON.stringify(url(
              (modules['worker.js'] ?? '').replaceAll(
                '"./app.js"',
                JSON.stringify(
                  url(
                    (modules['app.js'] ?? '')
                      .replace("'./tests.js'", JSON.stringify(tests)),
                  ),
                ),
              ),
            )),
        )
      let program = await import(url(source))
      return await new program.default().run(bridge)
    } finally {
      delete (globalThis as Record<string, unknown>)[key]
    }
  }
  return { seen, bindings: { ESBUILD, CODE_MODE } }
}

// A hub as a church's teams would use it: each letter's attachments are filed
// under the team its subject names, and a team reads only its own papers.
export let HUB: Record<string, string> = {
  'vocab.json': JSON.stringify({
    $defs: {
      paper: {
        properties: {
          team: { type: 'string' },
          file: { type: 'string', ref: 'entity', death: 'detach' },
          use: { type: 'string', ref: 'entity', death: 'detach' },
        },
      },
      on_email: {
        tool: true,
        description: 'File an email that arrived',
        worker: '/on-email',
        input: { binding: { type: 'object' } },
        discoverable: false,
      },
    },
  }),
  'worker.js': `
    let read = async (door, q) => {
      let r = await door.fetch('/query?q=' + encodeURIComponent(q))
      if (!r.ok) throw new Error(await r.text())
      return await r.json()
    }
    export default {
      async fetch(request, env) {
        let { pathname } = new URL(request.url)
        if (pathname.endsWith('/hub/state')) {
          if (!request.headers.get('x-yak-person')) {
            return new Response('Sign in', { status: 401 })
          }
          return Response.json({
            role: request.headers.get('x-yak-role'),
            papers: (await read(env.STORE, '.paper')).map((r) => r.paper.team),
          })
        }
        if (!pathname.endsWith('/on-email')) {
          return new Response('Not found', { status: 404 })
        }
        let { binding } = await request.json()
        let id = binding.entities[0]
        let [letter] = await read(env.APP, '.entity.eid=' + id + '&.mail&?doc')
        let links = await read(env.APP, '.edge.from=' + id + '&.contains&.edge')
        let ids = links.map(({ edge }) => edge.to)
        let files = await read(env.APP, '.entity.eid=' + ids.join(',') + '&.attachment')
        let team = letter.doc.title.split(':')[0].trim().toLowerCase()
        return Response.json({
          outputs: files.map(({ entity, attachment }, i) => ({
            slot: 'file-' + i,
            inputs: [id],
            components: {
              doc: {
                title: attachment.name,
                body: JSON.stringify([
                  request.headers.get('x-yak-person') ==
                    request.headers.get('x-yak-app-eid'),
                  request.headers.get('x-yak-role'),
                  !!request.headers.get('x-yak-command-call'),
                  !!request.headers.get('x-yak-command-at'),
                  !!request.headers.get('x-yak-command-source'),
                ]),
              },
              paper: { team, file: attachment.blob, use: entity.eid },
            },
          })),
        })
      },
    }`,
  'hub_test.ts': `
    let is = (a, b, why) => {
      if (JSON.stringify(a) != JSON.stringify(b)) {
        throw Error(why + ': ' + JSON.stringify(a) + ' is not ' + JSON.stringify(b))
      }
    }
    test('a letter is filed for its team alone', async ({ store, as, mail, role }) => {
      let owner = await as({ role: 'owner' })
      let { result: [command] } = await owner.store.query('.tool.name=on_email')
      await owner.store.apply({
        entity: { eid: '$inbox' },
        doc: { title: 'Each email' },
        builder: {
          query: '$t .mail.from=ana@example.com',
          to: command.entity.eid,
          immediate: true,
        },
      })
      let { letter, ran } = await mail({
        from: 'ana@example.com',
        subject: 'Finance: the budget',
        text: 'Attached.',
        attachments: [{ name: 'budget.txt', type: 'text/plain', body: 'Ten dollars' }],
      })
      is(ran.map((r) => [r.command, r.outputs.length, r.failed]), [['on_email', 1, undefined]], 'ran')
      for (let name of ['finance', 'youth']) {
        await role(name, { level: 'viewer', abilities: [
          { act: 'read', query: '.paper.team=' + name },
          { act: 'read', query: '.blob&.papers_file.paper.team=' + name },
          { act: 'read', query: '.attachment&.papers_use.paper.team=' + name },
        ] })
      }
      let ruth = await as({ role: 'finance' }), sam = await as({ role: 'youth' })
      let state = async (who) => (await who.fetch('hub/state')).json()
      is(await state(owner), { role: 'owner', papers: ['finance'] }, 'owner')
      is(await state(ruth), { role: 'viewer', papers: ['finance'] }, 'finance')
      is(await state(sam), { role: 'viewer', papers: [] }, 'youth')
      is((await (await as()).fetch('hub/state')).status, 401, 'a stranger')
      let { result: [paper] } = await owner.store.query('.paper')
      let sha = paper.paper.file
      let { result: reps } = await owner.store.query('.representation')
      let at = 'api/blob/' + sha + '/' + reps[0]?.entity.eid
      is(await (await ruth.fetch(at)).text(), 'Ten dollars', 'her file')
      is((await sam.fetch(at)).status, 404, 'not his file')
      let refused = await ruth.store.apply({ entity: { eid: '$x' }, paper: { team: 'finance' } })
        .then(() => 'written', (e) => e.status)
      is(refused, 403, 'a viewer writes nothing')
      let { result: [told] } = await owner.store.query('.paper&?doc')
      is(JSON.parse(told.doc.body), [true, 'editor', true, true, true], 'the call is the app\\'s')
      is((await owner.fetch('api/choose', { method: 'POST' })).status, 501, 'a door no test runs')
      let { result: tools } = await owner.store.query('.tool')
      let other = tools.find((t) => t.tool.name != 'on_email')
      await owner.store.apply({
        entity: { eid: '$other' },
        doc: { title: 'Not a worker command' },
        builder: {
          query: '$t .mail.from=bo@example.com',
          to: other.entity.eid,
          immediate: true,
        },
      })
      let second = await mail({ from: 'bo@example.com', subject: 'Hello' })
      is(second.ran.map((r) => [r.outputs.length, !!r.failed]), [[0, true]], 'not run')
      let next = await mail({
        from: 'ana@example.com',
        subject: 'Youth: the trip',
        attachments: [{ name: 'restricted.txt', type: 'text/markdown', body: 'Ten dollars' }],
      })
      is(next.ran.map((r) => [r.command, r.outputs.length, r.failed]), [['on_email', 1, undefined]], 'the next letter ran')
      let { result: all } = await owner.store.query('.representation')
      let privateRep = all.find((r) => r.representation.name === 'restricted.txt')
      let restricted = 'api/blob/' + sha + '/' + privateRep.entity.eid
      let known = await ruth.fetch(restricted)
      is([known.status, known.headers.get('content-type'), known.headers.get('content-disposition').includes('restricted'), known.headers.get('content-disposition').includes('budget.txt')], [200, 'text/plain', false, true], 'a known private version says only what she reads')
      is((await sam.fetch(restricted)).headers.get('content-type'), 'text/markdown', 'the private version is intact')
      let short = await ruth.fetch('api/blob/' + sha)
      is(short.status, 302, 'short address')
      is(new URL(short.headers.get('location')).pathname.endsWith(at), true, 'short address stays on the readable use')
      is((await ruth.fetch(at)).headers.get('content-disposition').includes('budget.txt'), true, 'team filename')
      let { result: attachments } = await ruth.store.query('.attachment')
      is(attachments.map((r) => r.attachment.name), ['budget.txt'], 'distinct attachment rows')
      await role('bytes', { level: 'viewer', abilities: [{ act: 'read', query: '.blob' }] })
      let bytes = await as({ role: 'bytes' })
      let bare = await bytes.fetch('api/blob/' + sha)
      let neutral = await bytes.fetch(new URL(bare.headers.get('location')).pathname.split('/api/blob/').pop().replace(/^/, 'api/blob/'))
      is([neutral.status, neutral.headers.get('content-type'), neutral.headers.get('content-disposition'), neutral.headers.get('last-modified')], [200, 'application/octet-stream', null, null], 'blob-only framing')
      let guessed = await bytes.fetch(at)
      is([guessed.status, guessed.headers.get('content-disposition')], [200, null], 'blob access does not grant a filename')
      let { result: mine } = await sam.store.query('.mail')
      is(mine, [], 'a team reads no letters')
    })`,
}
