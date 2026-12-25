// What `yak release serve` does (./cli.ts): it names a release directory as an
// app of the stack it is run against, says so beside the child's own graph
// (./app-stack.ts `Placed`), and starts the child through the children loan.
// The stack's listener answers it from then on (@yaks/serving/routes).
import { childPath, person as working, read } from '@yaks/cli/config'
import { served } from '@yaks/api/address'
import * as disk from '@yaks/file/io'
import { Refused } from '@yaks/graph/errors'
import type { Host } from '@yaks/host'
import { used } from '@yaks/host/config'
import { MODES } from '@yaks/member/words'
import { vouched } from '@yaks/platform/caller'
import { SLUG, storeName } from '@yaks/platform/names'
import { line } from '@yaks/query'
import { forwarding } from '@yaks/store/door'
import { checked, PLACED, type Placed } from './app-stack.ts'

/** How a release is served. */
export type Serving =
  & Pick<Placed, 'worker' | 'model' | 'modules' | 'catalog'>
  & { slug?: string; space?: string; access?: string }

type Parent = Pick<Host, 'graph' | 'config' | 'children'>

let whole = (path?: string) => path && disk.resolve(path)

/** Serve the release at `dir` as an app of `host`, whose config is at `path`:
 * the app's address. */
export let serve = async (
  host: Parent,
  path: string,
  dir: string,
  { space: at = 'local', access, worker, model, modules, catalog, ...said }:
    Serving = {},
): Promise<string> => {
  let { graph, config } = host
  let [children] = Object.values(host.children ?? {})
  if (
    !config.stacks?.app || !children ||
    !config.plugins?.some((p) => used(p) == '@yaks/serving')
  ) {
    throw new Refused(
      `${path} serves no apps: list @yaks/process and {"use": ` +
        '"@yaks/serving", "facets": ["routes"]} in its plugins, and give it ' +
        '"stacks": {"app": {"use": "@yaks/release/app-stack"}}',
    )
  }
  let release = disk.resolve(dir)
  let slug = said.slug ?? disk.basename(release).toLowerCase()
  if (!SLUG.test(slug)) {
    throw new Refused(
      `${slug} cannot be an app's address: name one with --slug`,
    )
  }
  if (access && !(MODES as readonly string[]).includes(access)) {
    throw new Refused(`--access is one of ${MODES.join(', ')}`)
  }
  await checked(release)

  let [space] = await graph.read(line`.space.slug=${at}`)
  space ??= (await graph.apply([{
    entity: { eid: '$space' },
    space: { slug: at },
  }]))[0]
  let [app] = await graph.read(
    line`.app.slug=${slug}&.app.space=${space.entity.eid}`,
  )
  let was = app?.app as { access?: string; store?: string } | undefined
  let mode = access ?? was?.access ?? 'private'
  if (!app || was?.access != mode) {
    app = (await graph.apply([{
      entity: { eid: app?.entity.eid ?? '$app' },
      app: { space: space.entity.eid, slug, access: mode, version: 0 },
    }]))[0]
  }

  let { eid } = app.entity
  let name = storeName({ slug: at }, { slug, store: was?.store })
  let person = await working({ graph, config })
  let kept = disk.dirname(read(childPath(path, 'app', name)).db!)
  await disk.mkdir(kept, { recursive: true })
  await disk.writeTextFile(
    disk.join(kept, PLACED),
    JSON.stringify(
      {
        release,
        app: { eid, slug },
        space: { eid: space.entity.eid, slug: at },
        person,
        worker,
        model,
        modules: whole(modules),
        catalog: whole(catalog),
      } satisfies Placed,
      null,
      2,
    ),
  )

  // One already up holds the words and options it started with.
  let child = children.child('app', name)
  await child.stop?.()
  let url = `${served(config)}/${slug}/`
  let req = new Request(new URL('/', url))
  forwarding(req, name, { eid, space: space.entity.eid, access: mode })
  if (person) {
    for (
      let [k, v] of Object.entries(vouched({ person, role: 'owner' }))
    ) req.headers.set(k, v)
  }
  let answer = await child.fetch(req)
  await answer.body?.cancel()
  if (answer.status >= 500) {
    throw new Error(`${name} answered ${answer.status} for its front page`)
  }
  return url
}
