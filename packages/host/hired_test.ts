// What a declared worker composes, and the declarations a stack refuses.
import { equal, test, throws } from '@yaks/testing'
import type { Config, Options, Worker } from './config.ts'
import type { Load } from './facets.ts'
import type { Host } from './mod.ts'
import { hired } from './hired.ts'
import { roster } from './workers.ts'

let docs = [{
  $defs: {
    letter: { component: true, properties: {} },
    mail_post: { effect: true, created: ['letter'] },
    mail_copy: { effect: true, created: ['letter'] },
  },
}]
let run = () => {}
let from = { from: 'post@example.com' }
let stack = (letters: Worker): Config => ({
  plugins: [{ use: 'mail', with: from }],
  workers: { letters },
})
// The worker, and what its plugin's factory was given.
let made = async (letters: Worker, extra = {}) => {
  let given: { host?: Host; options?: Options } = {}
  let effects = (host: Host, options: Options) => {
    given = { host, options }
    return { mail_post: run, mail_copy: run, ...extra }
  }
  let load = ((_plugin: string, name: string) =>
    Promise.resolve(
      ({ vocab: { docs }, effects: { effects } } as Record<string, unknown>)[
        name
      ] ?? null,
    )) as Load
  let { handlers } = await hired(stack(letters), 'letters', load)
  return { names: Object.keys(handlers), given }
}

test("a worker takes its plugin's effects, with the stack's options", async () => {
  let { names, given } = await made({ plugins: ['mail'] })
  equal(names, ['mail_post', 'mail_copy'])
  equal(given.options, from)
})

test('an entry that names words takes only those effects', async () => {
  let { names } = await made({
    plugins: [{ use: 'mail', words: ['letter', 'mail_post'] }],
  })
  equal(names, ['mail_post'])
})

test("a worker's host has no graph", async () => {
  let { given } = await made({ plugins: ['mail'] })
  await throws(() => given.host!.graph, 'opens no graph')
})

test('code for an effect its plugin does not declare is refused', async () => {
  await throws(
    () => made({ plugins: ['mail'] }, { mail_typo: run }),
    'mail handles mail_typo, which it does not declare',
  )
})

let declared = [{ plugin: 'mail', effects: [{ name: 'mail_post' }] }]
test('an effect has one worker, and its plugin is in the stack', async () => {
  await throws(
    () =>
      roster({
        plugins: ['mail'],
        workers: { a: { plugins: ['mail'] }, b: { plugins: ['mail'] } },
      }, declared),
    'mail_post is run by both workers a and b',
  )
  await throws(
    () => roster({ workers: { a: { plugins: ['git'] } } }, declared),
    'the worker a runs git, which is not in plugins',
  )
})

test("an entry that names no words takes the stack's own", async () => {
  let load = ((_plugin: string, name: string) =>
    Promise.resolve(
      ({
        vocab: { docs: [], named: docs },
        effects: { effects: () => ({ mail_post: run, mail_copy: run }) },
      } as Record<string, unknown>)[name] ?? null,
    )) as Load
  let { handlers } = await hired(
    {
      plugins: [{ use: 'mail', words: ['letter', 'mail_post'] }],
      workers: { letters: { plugins: ['mail'] } },
    },
    'letters',
    load,
  )
  equal(Object.keys(handlers), ['mail_post'])
})

test('a provider an entry names lends the worker its sender', async () => {
  let given: Host | undefined
  let sender = { send: () => Promise.resolve({}) }
  let modules: Record<string, unknown> = {
    'mail/vocab': { docs },
    'mail/effects': {
      effects: (host: Host) => {
        given = host
        return { mail_post: run }
      },
    },
    'post/graph': { senders: () => ({ post: sender }) },
  }
  let asked: string[] = []
  let load = ((plugin: string, name: string) => {
    asked.push(`${plugin}/${name}`)
    return Promise.resolve(modules[`${plugin}/${name}`] ?? null)
  }) as Load
  await hired(
    {
      plugins: ['mail', 'post'],
      workers: {
        letters: { plugins: ['mail', { use: 'post', facets: ['graph'] }] },
      },
    },
    'letters',
    load,
  )
  equal(Object.keys(given?.senders ?? {}), ['post'])
  equal(asked.includes('mail/graph'), false)
})
