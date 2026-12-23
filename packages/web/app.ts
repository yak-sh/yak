// Browser applications are contributed by configured plugins through ./web.
// The door chooses a contribution; it knows neither that app's state nor views.
import { subpath } from '@yaks/cli/facets'
import { type Plug, used } from '@yaks/host/config'
import type { Vocab } from '@yaks/vocab'

/** Source assets an application contributes to the browser door. */
export type Application = {
  entry: URL
  mount: URL
  /** Non-entity page paths this application serves. */
  pages?: (vocab: Vocab) => string[]
  /** Its sheets, in the order they are laid. */
  styles?: URL | URL[]
}
export type WebFacet = { app: Application }
/** The application a config chose, and the plugin contributing it. */
export type Chosen = Application & { plugin: string }

/** The configured application. A selector resolves multiple contributions. */
export let application = async (
  plugins: Plug[],
  selected?: string,
  load: (plugin: string) => Promise<WebFacet | null> = (p) => subpath(p, 'web'),
): Promise<Chosen> => {
  let found = (await Promise.all(plugins.map(async (p) => {
    let name = used(p)
    let facet = await load(name)
    return facet?.app ? [{ name, app: facet.app }] : []
  }))).flat()
  let choices = selected ? found.filter((f) => f.name == selected) : found
  if (choices.length != 1) {
    throw new Error(
      `browser door needs one configured ./web application${
        selected ? ` named ${selected}` : ''
      }; found ${choices.length}`,
    )
  }
  return { ...choices[0].app, plugin: choices[0].name }
}
