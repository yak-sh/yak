// `yak release serve <dir>`: an app’s release directory served on this
// machine as an app of its stack (./serve.ts). `yak release test <dir>`: the
// app's own tests, run there (./local-tests.ts).
import type { CliCommand } from '@yaks/cli/host'
import { Refused } from '@yaks/graph/errors'

export let commands: CliCommand[] = [{
  name: 'release_serve',
  noun: 'release',
  verb: 'serve',
  title: 'Serve an app’s release directory on this machine',
  description:
    'Serve an app’s release directory as an app of this machine’s stack, ' +
    'from the same plugins yaks.app serves it with, at /<slug>/ on the ' +
    'address `yak serve` listens on. Run it again after changing the ' +
    'app’s vocab.json; its pages are read as they stand.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['dir'],
    properties: {
      dir: { type: 'string', description: 'the release directory' },
      slug: {
        type: 'string',
        description: 'the app’s address (default the directory’s name)',
      },
      space: {
        type: 'string',
        description: 'the space it is in, by slug (default local)',
      },
      access: {
        type: 'string',
        enum: ['private', 'public', 'open', 'friends'],
        description:
          'who may open it: private (the default), public to read, or open ' +
          'to write',
      },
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
          'the folder compiled modules are kept in (default beside ' +
          'the app’s graph); releases sharing one compile each file ' +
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
  run: async (args, host, context) => {
    let { serve } = await import('./serve.ts')
    let { dir, model, 'model-url': url, ...at } = args as {
      dir: string
      model?: string
      'model-url'?: string
      slug?: string
      space?: string
      access?: string
      modules?: string
      catalog?: string
      worker?: boolean
    }
    if (!model != !url) {
      throw new Refused('--model and --model-url go together')
    }
    let lent = model && url ? { url, name: model } : undefined
    context.out(
      await serve(host, context.config!, dir, { ...at, model: lent }),
    )
    return 0
  },
}, {
  name: 'release_test',
  noun: 'release',
  verb: 'test',
  title: 'Run an app’s tests from its release directory',
  description:
    'Run the *_test.ts and *_test.js files of an app’s release directory on ' +
    'this machine, as app_test runs them on yaks.app: with made-up people in ' +
    'the app’s roles, and made-up letters its immediate builders answer. ' +
    'Each file has an empty store of its own in memory, dropped afterward. ' +
    'Nothing is sent, and no app being served is touched.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['dir'],
    properties: {
      dir: { type: 'string', description: 'the release directory' },
      paths: {
        type: 'array',
        items: { type: 'string' },
        description: 'the test files to run, from the directory (default all)',
      },
      access: {
        type: 'string',
        enum: ['private', 'public', 'open', 'friends'],
        description: 'who may open the app under test (default private)',
      },
      catalog: {
        type: 'string',
        description:
          'the toolkit catalog @yaks dependencies compile from, as ' +
          'bin/compiler-packages.ts writes it',
      },
    },
  },
  positional: ['dir', 'paths...'],
  run: async (args, _host, context) => {
    let { testsRan } = await import('./local-tests.ts')
    let { ranSaid } = await import('./app-tests.ts')
    let { dir, ...how } = args as {
      dir: string
      paths?: string[]
      access?: string
      catalog?: string
    }
    let run = await testsRan(dir, how)
    context.out(ranSaid(run))
    return run.failed ? 1 : 0
  },
}]
