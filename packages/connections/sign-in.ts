import { line } from '@yaks/query'
import { secretEids } from '@yaks/secrets'
import { BROKERS, brokerSecret } from './brokers.ts'
import { clientSecret } from './clients.ts'
import { connectable, type Integration, type Read } from './integrations.ts'

let setupOf = (i: Integration) =>
  i.broker
    ? Object.hasOwn(BROKERS, i.broker.name) && brokerSecret(i.broker.name)
    : i.client && clientSecret(i.client)

/** Which built integrations have sign-in configured, for showing setup links.
 * Read the directory's sealed records together. The sign-in itself reads its
 * credential from the vault when the person follows the link. */
export let configuredConnections = async (
  read: Read,
  integrations: Integration[],
  brokers: string[] = [],
): Promise<{ integrations: Set<string>; brokers: Set<string> }> => {
  let setups = integrations.filter((i) => i.built).map((i) => {
    let name = setupOf(i)
    return { i, eids: name ? secretEids(name) : [] }
  })
  let brokerSetups = brokers.filter((name) => Object.hasOwn(BROKERS, name))
    .map((name) => ({ name, eids: secretEids(brokerSecret(name)) }))
  let ids = [
    ...new Set([...setups, ...brokerSetups].flatMap(({ eids }) => eids)),
  ]
  let rows = ids.length
    ? await read(
      line`.entity.eid=${ids}&.secret.value&!provisional&!failed&.fields=entity.eid`,
    )
    : []
  let kept = new Set(rows.map((row) => row.entity.eid))
  let configured = (eids: string[]) => eids.some((e) => kept.has(e))
  return {
    integrations: new Set(
      setups.filter(({ i, eids }) => connectable(i, configured(eids))).map((
        { i },
      ) => i.name),
    ),
    brokers: new Set(
      brokerSetups.filter(({ eids }) => configured(eids))
        .map(({ name }) => name),
    ),
  }
}

export let configuredSignIns = async (
  read: Read,
  integrations: Integration[],
): Promise<Set<string>> =>
  (await configuredConnections(read, integrations)).integrations
