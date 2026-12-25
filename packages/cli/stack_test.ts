// A child whose kind names a module is composed from what that module gives it,
// told the child's name and the directory its graph is kept in.
import { cleanup, equal, test } from '@yaks/testing'
import { childPath } from './config.ts'
import { type Child, stacked } from './stack.ts'

let dir = await Deno.makeTempDir()
let path = `${dir}/yak.json`
await Deno.writeTextFile(
  path,
  JSON.stringify({
    db: 'meta.db',
    person: 'ada',
    plugins: ['@yaks/task'],
    stacks: { app: { use: '@acme/app' }, git: { plugins: ['@yaks/doc'] } },
  }),
)

test('a kind’s module makes its child whole, and no other config asks one', async () => {
  cleanup(() => Deno.remove(dir, { recursive: true }))
  let told: Child[] = []
  let load = () =>
    Promise.resolve({
      stack: (child: Child) => {
        told.push(child)
        return {
          config: { ...child.config, plugins: ['@acme/shelf'] },
          lent: { docs: [{ $defs: {} }] },
        }
      },
    })
  let app = await stacked(childPath(path, 'app', 'ada/menu'), load)
  equal([app.config.plugins, app.config.person, app.lent.docs], [
    ['@acme/shelf'],
    'ada',
    [{ $defs: {} }],
  ])
  equal(told.map(({ name, dir }) => [name, dir]), [
    ['ada/menu', `${dir}/stacks/app/ada%2Fmenu`],
  ])
  let git = await stacked(childPath(path, 'git', 'ada'), load)
  equal([git.config.plugins, git.lent], [['@yaks/doc'], {}])
  equal((await stacked(path, load)).config.plugins, ['@yaks/task'])
  equal(told.length, 1)
})
