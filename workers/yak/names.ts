import {
  keepName as keep,
  type NameSource,
  suppliedName,
} from '@yaks/directory/named'
import { KERNEL, type Meta } from '@yaks/platform/meta'

export { suppliedName as chose }

export { nameOf } from '@yaks/directory/named'

/** Keep a name through the kernel's directory. */
export let keepName = (
  store: Meta,
  person: string,
  name: string | null,
  source: NameSource,
  options?: Parameters<typeof keep>[4],
) =>
  keep(
    {
      read: (q) => store.query(q as never),
      apply: (bundles) => store.apply(bundles, KERNEL),
    },
    person,
    name,
    source,
    options,
  )
