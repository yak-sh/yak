// Some items a person selects live in the directory. Read only the
// projections the person sees, never raw account or credential rows.
import type { Bundle } from '@yaks/graph'
import type { App, Role, Space } from '@yaks/platform/directory-types'
import type { Holder } from '@yaks/platform/directory-types'
import { asked } from '@yaks/graph/tools'
import { SHOW_MISSING } from '@yaks/graph/errors'
import { CallError } from '@yaks/tools/errors'
import type { Tool } from '@yaks/session'
import { pageOf } from '@yaks/connections/connections-page'

let selectedApp = (
  id: string,
  reach: { app: App; space: Space }[],
): Bundle | undefined => {
  let found = reach.find(({ app }) => app.eid == id)
  if (!found) return
  let { app, space } = found
  return {
    entity: { eid: id },
    doc: { title: app.title },
    app: { space: space.slug, slug: app.slug, version: app.version },
  }
}

type Seat = { role: Role; space: Space }
type Source = {
  seat: () => Promise<Seat | undefined>
  people: () => Promise<(Omit<Holder, 'place' | 'link'> & { eid: string })[]>
  friends: () => Promise<{ person: string; name: string; standing: string }[]>
  connections: (seat: Seat) => Promise<Bundle>
}

let selectedItem = async (
  id: string,
  source: Source,
): Promise<Bundle | undefined> => {
  let seat = await source.seat()
  if (!seat || seat.space.trashed) return
  let entity = { eid: id }
  let { space, role } = seat
  if (space.eid == id) {
    return { entity, doc: { title: space.title }, space: { slug: space.slug } }
  }
  let friend = (await source.friends()).find((f) => f.person == id)
  if (friend) {
    return {
      entity,
      doc: { title: friend.name },
      friend: { standing: friend.standing },
    }
  }
  if (role != 'owner') return
  let person = (await source.people()).find((p) => p.eid == id)
  if (person) return { entity, holder: person }
  let page = pageOf([await source.connections(seat)])
  if (!page) return
  let own = page.list.find((c) => c.eid == id)
  if (own) {
    let { integration, title, standing, apps, held } = own
    return { entity, connection: { integration, title, standing, apps, held } }
  }
  let loan = page.borrowed.find((c) => c.eid == id)
  if (loan) {
    let { integration, lender, app } = loan
    return { entity, borrowed: { integration, lender, app } }
  }
  let server = page.mcp?.servers.find((s) => s.id == id)
  if (server) {
    let { name, enabled, status, apps } = server
    return { entity, mcp_server: { name, enabled, status, apps } }
  }
  let trash = page.trash?.find((t) => t.id == id)
  if (trash) return { entity, trash }
}

/** For a selected item, let graph_show include its directory projection.
 * App ids name the app in the directory and its access settings in the app.
 * Everything else goes to the ordinary scoped read first. */
export let withSelection = (
  tool: Tool,
  reach: { app: App; space: Space }[],
  source: Source,
  value: (rows: Bundle[]) => Record<string, unknown>,
): Tool => ({
  ...tool,
  parameters: {
    ...tool.parameters,
    properties: {
      ...tool.parameters.properties as Record<string, unknown>,
      selected: {
        type: 'boolean',
        description:
          'Read a selected item by id, including visible directory details.',
      },
    },
  },
  run: async ({ selected, ...args }, context) => {
    if (!selected || args.self) return tool.run(args, context)
    let { ids } = asked(args)
    if (ids.length != 1) return tool.run(args, context)
    let [id] = ids
    let row = selectedApp(id, reach)
    if (!row) {
      try {
        return await tool.run(args, context)
      } catch (error) {
        if (!(error instanceof CallError) || error.code != SHOW_MISSING) {
          throw error
        }
        row = await selectedItem(id, source)
        if (!row) throw error
      }
    }
    return {
      text: JSON.stringify([row]),
      with: {
        heard: {},
        output: { source: context!.call.entity.eid, value: value([row]) },
      },
    }
  },
})
