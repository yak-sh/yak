// A custom integration's icon: the one its owner supplies, or its site's.
import { INTEGRATION, type Integration, integrationEid, known } from './mod.ts'
import type { Bundle, Comp } from '@yaks/graph'
import { token } from '@yaks/graph/guard'
import type { Line } from '@yaks/query'
import {
  ICON_LIMIT,
  keepIcon,
  remoteIcon,
  siteIcon,
} from './integration-icons.ts'
import type { Bucket } from '@yaks/blob'
import { KERNEL, type Meta } from '@yaks/platform/meta'
import { caught } from '@yaks/workerd/defects'
import { refuse } from '@yaks/tools/arguments'

/** Store an explicitly provided icon after checking who may change it. */
export let suppliedIcon = async (
  bucket: Bucket,
  graph: Pick<Meta, 'query'>,
  name: string,
  owner: string,
  value: string | File,
): Promise<string> => {
  let i = await known(
    (q) => typeof q == 'string' ? graph.query(q as Line) : [],
    name,
  )
  if (i && (i.built || i.owner != owner)) {
    throw refuse(
      'image',
      'Only the owner of a custom integration can change its icon.',
    )
  }
  if (value instanceof File && value.size > ICON_LIMIT) {
    throw refuse('image', 'Choose an icon under 1 MB.')
  }
  return await keepIcon(
    bucket,
    typeof value == 'string'
      ? await remoteIcon(value)
      : new Uint8Array(await value.arrayBuffer()),
  )
}

/** Fill an empty icon from its site. A concurrent site edit or explicit icon wins. */
export let discoverIcon = async (
  bucket: Bucket,
  graph: Pick<Meta, 'query' | 'apply'>,
  i: Integration,
): Promise<string | undefined> => {
  if (i.built || !i.site || i.image || i.logo || i.categories && !i.owner) {
    return
  }
  try {
    let bytes = await siteIcon(i.site)
    if (!bytes) return
    let image = await keepIcon(bucket, bytes)
    let latest = await known(
      (q) => typeof q == 'string' ? graph.query(q as Line) : [],
      i.name,
    )
    if (
      !latest || latest.site != i.site || latest.image || latest.logo ||
      latest.built
    ) return
    await graph.apply([{
      entity: { eid: integrationEid(i.name) },
      [INTEGRATION]: { image },
      $was: { [INTEGRATION]: { site: token(i.site), image: null, logo: null } },
    }], KERNEL)
    return image
  } catch (e) {
    caught(e, { request: 'integration icon discovery', integration: i.name })
  }
}

/** A connection_need's icon, around the call: one it was given is kept and its
 * address put in `input`, then the site of a custom integration that gave none
 * is asked for its own, written on the row the call made. */
export let needIcon = (host: {
  read: Parameters<typeof known>[0]
  bucket: Bucket
  graph: Pick<Meta, 'query' | 'apply'>
}) =>
async (
  input: Comp,
  owner: boolean,
): Promise<(made: Bundle[]) => Promise<void>> => {
  let { read, bucket, graph } = host
  let name = String(input.integration ?? '')
  if (!name) return async () => {}
  let earlier = input.site != null || input.image != null
    ? await known(read, name)
    : undefined
  if (earlier?.built) delete input.image
  if (input.image != null) {
    if (!owner) {
      throw refuse('access', 'Only the owner can set an integration icon.')
    }
    input.image = await suppliedIcon(
      bucket,
      graph,
      name,
      String(input.owner),
      String(input.image),
    )
  }
  return async (made) => {
    if (earlier?.built || input.site == null || input.image != null) return
    let current = await known(read, name)
    if (!current?.site || current.site == earlier?.site) return
    let image = await discoverIcon(bucket, graph, current)
    let row = made.find((b) => b[INTEGRATION])
    if (image && row) {
      row[INTEGRATION] = { ...(row[INTEGRATION] as Comp), image }
    }
  }
}
