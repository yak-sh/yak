// Seed only the platform rows missing inside the directory transaction.
import { type Bundle, mint, type Tx } from '@yaks/graph'
import { after, together } from '@yaks/fp'
import { line } from '@yaks/query'
import { pick } from '@yaks/persona/name'
import { ADMIN } from '@yaks/platform/bots'
import { META, META_STORE } from '@yaks/platform/directory-names'
import { PLATFORM_SPACE } from '@yaks/platform/names'

export let SEED_DIRECTORY: string = '$seedDirectory'

/** The directory's own rows, filling only what the current transaction lacks. */
export let directorySeed = (
  { read }: Pick<Tx, 'read'>,
): Bundle[] | Promise<Bundle[]> =>
  after(
    together([
      read(line`.space.store=${PLATFORM_SPACE}`),
      read(line`.person&.email.address=${ADMIN}`),
    ]),
    ([[space], [admin]]) => {
      let seat = space && admin
        ? read(
          line`.member.space=${space.entity.eid}&.member.person=${admin.entity.eid}`,
        )
        : []
      return after(seat, (seats) => seedRows(space, admin, !!seats.length))
    },
  )

let seedRows = (
  space: Bundle | undefined,
  admin: Bundle | undefined,
  seat: boolean,
): Bundle[] => {
  let bundles: Bundle[] = []
  let spaceId = space?.entity.eid ?? mint()
  let adminId = admin?.entity.eid ?? mint()
  if (!space) {
    bundles.push({
      entity: { eid: spaceId },
      doc: { title: META.space },
      // Its handle is the bare slug, as every space from before handles
      // wears its original slug as its handle (925e91572).
      space: { slug: META.space, store: PLATFORM_SPACE },
      operator: { name: pick(META.space) },
    }, {
      entity: { eid: mint() },
      doc: { title: META.app },
      // The one app whose handle is not minted (`handle`): the meta store is
      // the object this very row is being written into, and it has been called
      // `yak/platform` since the platform's first day. Said outright rather
      // than left to the backfill, which would only ever arrive at the same
      // string by a longer road. Private, as every app is born with its mode
      // said (`appOf` reports one without) and as the live one stands.
      app: {
        slug: META.app,
        space: spaceId,
        store: META_STORE,
        access: 'private',
      },
    })
  }
  if (!admin) {
    bundles.push({
      entity: { eid: adminId },
      person: {},
      email: { address: ADMIN },
    })
  }
  if (!seat) {
    bundles.push({
      entity: { eid: mint() },
      // Owner: the gate on every platform act is a seat in `yak` and the role
      // it names — the fee is set by an owner of it (sell.ts `fees`), and the
      // meter and a sale answer to the same authority.
      member: {
        space: spaceId,
        person: adminId,
        role: 'owner',
      },
    })
  }
  return bundles
}
