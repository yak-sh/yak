// Hostnames are shared names: keep the provider's claim and mail while trashed.
import type { Kind } from './confirm.ts'
import type { Directory, Host } from './directory.ts'
import { release } from './domains.ts'
import { unmail } from './domain-mail.ts'
import type { Who } from './session.ts'
import type { Env } from './env.ts'
import { line } from '@yaks/query'
import { graphOf, zonesOf } from './domain-zone.ts'
import { vouched } from './session.ts'

export let binnedDomain = async (dir: Directory, host: Host, who: Who) => {
  if (!host.trashed) {
    await dir.apply(
      { entities: [{ entity: { eid: host.eid }, trashed: {} }] },
      vouched(who),
    )
  }
  return `${host.name} is in the trash. Its hostname, certificate and mail domain ` +
    'stay held so it can be restored. domain_attach with the same hostname restores it. ' +
    'Only an owner can permanently release it, through the confirmation page ' +
    'requested by domain_detach with purge: true.'
}

// The zone made for a domain connected by its nameservers goes with its
// hostname. A bought domain's zone is the registry's to keep, and a platform
// with no zones has none to remove.
let unzoned = async (env: Env, name: string) => {
  if (!env.CF_REGISTRAR_TOKEN) return
  let graph = graphOf(env)
  let [bought] = await graph.read(line`.domain_order.name=${name}`)
  if (bought) return
  let zones = zonesOf(env)
  let zone = await zones.standing(name)
  if (zone) await zones.remove(zone.id)
}

export let trashedDomain: Kind<Host> = {
  kind: 'domainerase',
  find: async (dir, space, target) =>
    (await dir.hosts(space)).find((h) => h.eid == target) ?? null,
  typed: (h) => h.name,
  title: (h) => `Release ${h.name} for good?`,
  until: () =>
    'Its hostname, certificate and mail domain remain held in the trash.',
  stop: (h) => h.trashed ? '' : 'Move this domain to the trash first.',
  lines: (_space, h) => [
    `${h.name}'s attachment and certificate, which another space may then claim`,
    ...h.mail ? [`its mail domain at ${h.mail.name}`] : [],
    'the chance to restore the attachment from the trash',
  ],
  press: (h) => `Release ${h.name} forever`,
  act: async (env, dir, space, h, who) => {
    await release(env, h.name)
    await unmail(env, h.mail)
    await unzoned(env, h.name)
    let senders = (await dir.hosts(space)).filter((s) => s.to == h.name)
    await dir.apply({
      entities: [
        { entity: { eid: h.eid }, tombstone: {} },
        ...senders.map((s) => ({
          entity: { eid: s.eid },
          hostname: { to: null },
        })),
      ],
    }, vouched(who))
    await dir.purgeTrashEntities([h.eid])
    return `${h.name} is permanently released. Remove its DNS records wherever its DNS is managed.`
  },
}
