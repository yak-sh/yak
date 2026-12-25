// The machine linked to a space, as far as the space's connections go: which
// link it has (@yaks/tunnel `machine_link`), and the rows that let it send
// through a connection or stop it. The door it calls is
// @yaks/serving/machine-link.
import { edgeEid, link as linked } from '@yaks/edge'
import type { Bundle } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import type { Space } from '@yaks/platform/directory-types'
import { line } from '@yaks/query'
import { EID } from '@yaks/tools/arguments'
import { CallError } from '@yaks/tools/errors'
import { comp } from './connection-reads.ts'
import { bindingOf, CONNECTION, holds, type Read, USES } from './mod.ts'

/** The component a link is kept in. */
export let MACHINE_LINK = 'machine_link'

let NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

/** The link of the machine at the end of one tunnel of a space. */
export let linkOf = (space: string, tunnel: string): string =>
  identityEid(MACHINE_LINK, [space, tunnel])

/** A space's tunnel, while it is up. */
export let standing = (s: Space | null): Space['tunnel'] =>
  s && !s.trashed && !s.tunnelTrashed ? s.tunnel : null

/** The link the machine at the end of a space's tunnel has, or would have:
 * nothing for a space with no tunnel up. */
export let machineOf = (space: Space): string | undefined => {
  let tunnel = standing(space)
  return tunnel ? linkOf(space.eid, tunnel.id) : undefined
}

let usesOf = async (read: Read, link: string) =>
  await read(line`.edge.from=${link}&.${USES}`)

// The space's connection a person names, by its id or its integration however
// they write it, among those `fits` admits.
let chosen = async (
  read: Read,
  space: Space,
  said: string,
  fits: (b: Bundle) => boolean,
): Promise<Bundle> => {
  let one: Bundle[] = []
  if (EID.test(said)) {
    one = await read(line`.entity.eid=${said}&.${CONNECTION}&*`)
  } else if (said) {
    let all = await read(line`.connection.owner=${space.eid}&*`)
    one = all.filter((b) =>
      bindingOf(String(comp(b, CONNECTION).integration)) == bindingOf(said)
    )
  }
  one = one.filter((b) => comp(b, CONNECTION).owner == space.eid && fits(b))
  if (one.length > 1) {
    let ids = one.map((b) => {
      let { title, account } = comp(b, CONNECTION)
      return `${b.entity.eid} (${title || account || 'no account named'})`
    }).join(', ')
    throw new CallError(
      'several_connections',
      `${space.slug} has several connections to ${said}; name one by its id: ${ids}`,
    )
  }
  if (!one.length) {
    throw new CallError(
      'no_connection',
      `choose a connected connection of ${space.slug}`,
    )
  }
  return one[0]
}

/** The rows that let a space's linked machine send through one of the space's
 * connections, read by `name`: by the integration's own name where none is
 * given, numbered where another connection has it. */
export let giving = async (
  read: Read,
  space: Space,
  connection: string,
  name = '',
): Promise<Bundle[]> => {
  let link = await linkedOf(read, space)
  let b = await chosen(read, space, connection, holds)
  let at = edgeEid(link, USES, b.entity.eid)
  let uses = await usesOf(read, link)
  let taken = new Set(
    uses.filter((l) => l.entity.eid != at).map((l) => comp(l, USES).binding),
  )
  let had = comp(uses.find((l) => l.entity.eid == at), USES).binding
  let base = bindingOf(String(comp(b, CONNECTION).integration))
  let binding = name || (typeof had == 'string' ? had : base)
  if (!NAME.test(binding)) {
    throw new CallError('bad_binding', 'binding is a name code can read')
  }
  if (name && taken.has(name)) {
    throw new CallError(
      'binding_taken',
      `the machine reads another connection as ${name}; name this one`,
    )
  }
  for (let n = 2; taken.has(binding); n++) binding = `${base.slice(0, 60)}_${n}`
  return [{
    ...linked(link, USES, b.entity.eid),
    [USES]: { binding, direct: false },
  }]
}

/** The rows that stop it. */
export let taking = async (
  read: Read,
  space: Space,
  connection: string,
): Promise<Bundle[]> => {
  let link = await linkedOf(read, space)
  let given = new Set((await usesOf(read, link)).map((l) => l.entity.eid))
  let at = (b: Bundle) => edgeEid(link, USES, b.entity.eid)
  let b = await chosen(read, space, connection, (b) => given.has(at(b)))
  return [{ entity: { eid: at(b) }, tombstone: {} }]
}

/** A space's machine's link, or the refusal of a space with none. */
export let linkedOf = async (read: Read, space: Space): Promise<string> => {
  let eid = machineOf(space)
  let [row] = eid ? await read(line`.entity.eid=${eid}&.${MACHINE_LINK}`) : []
  if (!eid || !row) {
    throw new CallError('no_link', `${space.slug}'s machine is not linked`)
  }
  return eid
}
