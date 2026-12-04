import { serving } from './compile.ts'
import { hex } from './home.ts'
import { shelf, under } from './shelf.ts'

// What this compiler is: its own sources and pins, and the Deno running them.
// What it builds is kept on the shelf under this, so another compiler never
// takes a build it might make differently.
let release = async (dir: URL) => {
  let texts = [`deno ${Deno.version.deno}`]
  let names = [...Deno.readDirSync(dir)].map((entry) => entry.name)
    .filter((name) =>
      /\.(?:ts|json)$/.test(name) && !name.endsWith('_test.ts') &&
      name != 'deno.lock'
    ).sort()
  for (let name of names) {
    texts.push(name, await Deno.readTextFile(new URL(name, dir)))
  }
  let bytes = new TextEncoder().encode(texts.join('\0'))
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
    .slice(0, 16)
}

// The host names its shelf when it starts the container (./container.ts).
let at = Deno.env.get('SHELF')
let kept = at ? shelf(at) : undefined
let shelves = kept && {
  packages: under(kept, 'npm'),
  builds: under(kept, `builds/${await release(new URL('.', import.meta.url))}`),
}

// Cloudflare sends SIGTERM before replacing the container. Finish the jobs
// already accepted so a rollout need not make their callers build twice.
let server = Deno.serve({ port: 8080 }, serving(undefined, shelves))
let stop = () => void server.shutdown()
Deno.addSignalListener('SIGTERM', stop)
await server.finished
Deno.removeSignalListener('SIGTERM', stop)
