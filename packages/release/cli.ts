// `yak release serve <dir>`: an app's release directory served on this
// machine as the store yaks.app keeps for it (./released.ts).
import type { CliCommand } from '@yaks/cli/host'
import { Refused } from '@yaks/graph/errors'

export let commands: CliCommand[] = [{
  name: 'release_serve',
  noun: 'release',
  verb: 'serve',
  title: 'Serve an app’s release directory on this machine',
  description:
    'Serve an app’s release directory on this machine: its vocab.json as the ' +
    'words of a store composed the way yaks.app composes an app’s, answering ' +
    'through POST /apply, /query, the /ws socket and /mcp until stopped.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['dir'],
    properties: {
      dir: { type: 'string', description: 'the release directory' },
      db: {
        type: 'string',
        description:
          'the store’s SQLite file, or :memory: (default .yak/store.db in ' +
          'the release directory)',
      },
      port: { type: 'number', description: 'the port to listen on' },
      hostname: { type: 'string', description: 'the interface to bind' },
      'model-url': {
        type: 'string',
        description:
          'an OpenAI-compatible server that asks no key, by its base ' +
          '(http://127.0.0.1:11434/v1), whose --model reads uploaded scans ' +
          'and pictures and answers document questions',
      },
      model: {
        type: 'string',
        description:
          'the vision model there; each page it reads and question it ' +
          'answers costs its tokens',
      },
      modules: {
        type: 'string',
        description:
          'the folder compiled modules are kept in (default .yak/modules in ' +
          'the release directory); releases sharing one compile each file ' +
          'and package once',
      },
      catalog: {
        type: 'string',
        description:
          'the toolkit catalog @yaks dependencies compile from, as ' +
          'bin/compiler-packages.ts writes it',
      },
      worker: {
        type: 'boolean',
        description:
          'run the release’s own worker.js for its pages and commands; only ' +
          'for code you trust, since nothing bounds the memory it takes or ' +
          'the addresses it calls',
      },
    },
  },
  positional: ['dir'],
  run: async (args, host) => {
    let { serve } = await import('./released.ts')
    let { dir, model, 'model-url': url, ...at } = args as {
      dir: string
      model?: string
      'model-url'?: string
      db?: string
      port?: number
      hostname?: string
      modules?: string
      catalog?: string
      worker?: boolean
    }
    if (!model != !url) {
      throw new Refused('--model and --model-url go together')
    }
    let lent = model && url ? { url, name: model } : undefined
    return await serve(dir, { ...at, model: lent }, host.stopping) ? 0 : 1
  },
}]
