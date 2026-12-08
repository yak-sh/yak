// A release's pages packed together (./hashed.ts `packsFor`).
import { equal, test } from '@yaks/testing'
import { packsFor } from './hashed.ts'
import { Unpacked } from './packs.ts'

let a = { sha: '', original: '', type: '' }
let assets = {
  'main.ts': { ...a, module: 'm' },
  'about.ts': { ...a, module: 'n' },
  'odd.ts': { ...a, module: 'o' },
}

// A pack of each root as its own file, or a refusal where it reaches
// `odd.ts`.
let bundle = ({ roots }: { roots: string[] }) => {
  if (roots.includes('odd.ts')) {
    return Promise.reject(new Unpacked('odd.ts computes'))
  }
  let files = roots.map((root, i) => [`pack-${i}.js`, root])
  return Promise.resolve({
    entries: Object.fromEntries(files.map(([file, root]) => [root, file])),
    files: Object.fromEntries(files),
    links: Object.fromEntries(files.map(([file]) => [file, []])),
  })
}

// The packs of `pages`, as each page's entries or its refusal, and the
// roots of each compile asked for.
let packed = async (pages: string[][]) => {
  let kept = new Map<string, Uint8Array>()
  let asked: string[][] = []
  let packs = await packsFor(
    {
      store: {
        read: (key) =>
          Promise.resolve(
            kept.get(key) ??
              (key.startsWith('packs/') ? null : new Uint8Array()),
          ),
        put: (key, bytes) => Promise.resolve(void kept.set(key, bytes)),
      },
      bundle: (job) => (asked.push(job.roots), bundle(job)),
    },
    pages,
    assets,
  )
  return {
    asked,
    packs: packs.map((p) => p && ('refused' in p ? p : Object.keys(p.entries))),
  }
}

test('a release’s pages pack in one compile, and one that will not pack leaves the others packed', async () => {
  equal(await packed([['main.ts'], ['about.ts']]), {
    asked: [['about.ts', 'main.ts']],
    packs: [['main.ts'], ['about.ts']],
  })
  equal(await packed([['main.ts'], ['odd.ts']]), {
    asked: [['main.ts', 'odd.ts'], ['main.ts'], ['odd.ts']],
    packs: [['main.ts'], { refused: 'odd.ts computes' }],
  })
})
