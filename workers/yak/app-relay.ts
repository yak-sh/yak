// Lend the effects an app's store relays (@yaks/operator/app-relay) this
// Worker's directory, stores, models and keys. What few effects need is loaded
// as one is run.
import { appRelay as relayOf } from '@yaks/operator/app-relay'
import { loansOf } from './app-loans.ts'
import { appStore, directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import type { Stored } from './facets/store.ts'
import { lexiconOf } from '@yaks/store/lexicons'
import { appVocab } from './vocab.ts'

export let appRelay = relayOf<Env>({
  directory: (env) => directoryOf(env.STORE),
  store: (env, space, app) => appStore(env.STORE, space, app, env),
  vocab: (manifest) => appVocab(manifest),
  time: (env) => env.CLOCK,
  loansOf: (plugin, at) => loansOf(plugin, at as unknown as Stored),
  operations: async (env, of) => {
    let [{ operationsHost }, { appSender }] = await Promise.all([
      import('./app-operations.ts'),
      import('./metered.ts'),
    ])
    return { operations: operationsHost, sender: appSender(env, of) }
  },
  turning: async () => {
    let [{ commanding }, { appModels }] = await Promise.all([
      import('./app-command.ts'),
      import('./models.ts'),
    ])
    return { commanding, models: appModels }
  },
  facing: async () => (await import('./faces.ts')).facing,
  calling: async () => (await import('./app-calls.ts')).calling,
  embedding: async () => (await import('./embedding-work.ts')).embedding,
  blog: async (at, check) => {
    let [{ publishBlog }, { COPY }, { fullFiles }, { ledger }] = await Promise
      .all([
        import('@yaks/site/blog-publisher'),
        import('./site/copy.ts'),
        import('./usage.ts'),
        import('./model-spend.ts'),
      ])
    return publishBlog(
      at,
      directoryOf(at.env.STORE),
      COPY,
      check,
      (space, writes) => fullFiles(at.env, space, writes),
      ledger(at.env),
    )
  },
  lexicon: ({ LEXICON }) => LEXICON ? () => lexiconOf(LEXICON) : null,
})
