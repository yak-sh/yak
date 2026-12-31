// Hostnames are shared names: keep the provider's claim and mail while trashed.
import type { Kind } from '@yaks/dashboard/confirm-kind'
import type { Directory, Host } from '@yaks/platform/directory-client'
import type { DomainsHost } from './domains-host.ts'
import { release } from './domains.ts'
import type { Who } from '@yaks/platform/caller'
import { releaseZone, zoneHeld } from './domain-zone.ts'
import { takenOut, unanswered } from '@yaks/domains/zone'
import { vouched } from '@yaks/platform/caller'
import { type Bundle, token } from '@yaks/graph'

export let binnedDomain = async (
  dir: Pick<Directory, 'apply'>,
  host: Host,
  who: Who,
): Promise<string> => {
  if (!host.trashed) {
    await dir.apply(
      { entities: [{ entity: { eid: host.eid }, trashed: {} }] },
      vouched(who),
    )
  }
  return `${host.name} is in the trash. The name and its mail stay held so it ` +
    'can be restored. domain_attach with the same hostname restores it. ' +
    'Only an owner can permanently release it, through the confirmation page ' +
    'requested by domain_detach with purge: true.'
}

/** A hostname to release, and the zone here that holds its DNS, if any. */
export type Releasing = Host & { zone: Awaited<ReturnType<typeof zoneHeld>> }

export let trashedDomain: Kind<Releasing, DomainsHost> = {
  kind: 'domainerase',
  find: async (dir, space, target, env) => {
    let h = (await dir.hosts(space)).find((h) => h.eid == target)
    return h ? { ...h, zone: await zoneHeld(env, space.eid, h.name) } : null
  },
  typed: (h) => h.name,
  title: (h) => `Release ${h.name} for good?`,
  until: () => 'The domain and its mail stay held in the trash.',
  stop: (h) => h.trashed ? '' : 'Move this domain to the trash first.',
  lines: (_space, h) => [
    `the hold on ${h.name}, which another space may then claim`,
    ...h.mail ? [`its mail at ${h.mail.name}`] : [],
    // Said while another name uses it too: that one may be released before
    // this page is pressed.
    ...h.zone?.theirs ? [takenOut(h.name)] : h.zone?.used
      ? [
        `the DNS records ${h.name} has here. The rest of the DNS for ` +
        `${h.zone.domain}, its mail records included, stays until the last ` +
        'name there is released, and then goes too',
      ]
      : h.zone
      ? [unanswered(h.zone.domain)]
      : [],
    'the chance to restore it from the trash',
  ],
  press: (h) => `Release ${h.name} forever`,
  act: async (env, dir, space, h, who) => {
    let box = env.erasures(dir)
    let zones: string[] = []
    await release(env, h.name)
    let dns = await releaseZone(
      env,
      space.eid,
      h,
      box ? (eid) => zones.push(eid) : undefined,
    )
    await env.mail.remove(h.mail)
    let senders = (await dir.hosts(space)).filter((s) => s.to == h.name)
    let entities: Bundle[] = [
      {
        entity: { eid: h.eid },
        tombstone: {},
        ...box
          ? {
            $was: {
              trashed: { at: token(h.trashed?.at) },
              tombstone: { '': null },
            },
          }
          : {},
      },
      ...zones.map((eid) => ({ entity: { eid }, domain_zone: null })),
      ...senders.map((s) => ({
        entity: { eid: s.eid },
        hostname: { to: null },
      })),
    ]
    if (box) {
      await box.record(
        h.eid,
        [
          { kind: 'hostname', id: h.eid },
          ...zones.map((id) => ({ kind: 'domain_zone', id })),
        ],
        entities,
        vouched(who),
      )
    } else await dir.apply({ entities }, vouched(who))
    await dir.purgeTrashEntities([h.eid, ...zones])
    if (box) await env.erased(dir, h.eid)
    return `${h.name} is permanently released. ` + (
      !dns
        ? 'Remove its DNS records wherever its DNS is managed.'
        : dns.left
        ? `We can no longer reach the account ${dns.domain}'s DNS is in, so ` +
          'remove the records we added there.'
        : dns.theirs
        ? 'The records we added to its DNS are gone, and any they replaced ' +
          'are back.'
        : dns.gone
        ? `The DNS we held for ${dns.domain} is gone too. To use it ` +
          'elsewhere, change its nameservers where it was bought.'
        : `The rest of the DNS for ${dns.domain} stays here, because another ` +
          'name there still uses it.'
    )
  },
}
