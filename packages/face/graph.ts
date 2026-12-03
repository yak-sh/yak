import { after, each } from '@yaks/fp'
import {
  type Bundle,
  type Comp,
  composed,
  dead,
  mint,
  Refused,
  type Tx,
} from '@yaks/graph'
import { hook, type Plugin } from '@yaks/graph/plugin'
import { writers } from '@yaks/graph/provenance'
import { line } from '@yaks/query'
import { rejectAutomatic } from './identification.ts'

let aspect = (row: Bundle | undefined, key: string) =>
  row?.[key] as Comp | undefined

let person = (row: Bundle | undefined, key = 'identified') => {
  let id = aspect(row, key)?.person
  return typeof id == 'string' ? id : undefined
}

let merged = (id: string, held: Rows, pending: Rows) =>
  pending.get(id)?.face_merged !== null && !!held.get(id)?.face_merged

type Move = { face: string; from?: string; to?: string }
type Rows = Map<string, Bundle>

let sampleGroups = (tx: Tx, held: Rows, pending: Rows, moves: Move[]) => {
  let groups = [...new Set(moves.flatMap(({ from, to }) => [from, to]))]
    .flatMap((id) =>
      id && held.get(id)?.face_group && !merged(id, held, pending) &&
        !pending.get(id)?.face_merged
        ? [id]
        : []
    )
  if (!groups.length) return []
  let touched = mint()
  return each(groups, [] as Bundle[], (patches, id) => {
    let group = held.get(id)!
    let sample = aspect(group, 'face_group')?.sample
    let joining = moves.find(({ to }) => to == id)?.face
    let leaving = moves.filter(({ from }) => from == id).map(({ face }) => face)
    let keep = (face: string | null) => {
      patches.push({
        entity: group.entity,
        face_group: { touched, sample: face },
      })
      return patches
    }
    if (typeof sample == 'string' && !leaving.includes(sample)) {
      return keep(sample)
    }
    if (joining || sample == null) return keep(joining ?? null)
    return after(
      tx.read(
        line`.face .identified.person=${id} .entity.eid!=${leaving} .limit=1`,
      ),
      ([next]) => keep(next?.entity.eid ?? null),
    )
  })
}

let active = (id: string, held: Rows, pending: Rows) => {
  let present = pending.get(id)
  return (held.has(id) || present) && !merged(id, held, pending) &&
    !(present && (dead(present) || present.face_merged))
}

let merging = (merges: Bundle[], held: Rows, pending: Rows) => {
  let targets = new Map<string, string>()
  for (let patch of merges) {
    let id = patch.entity.eid
    let group = held.get(id)
    let target = person(patch, 'face_merged')
    if (!group?.face_group || group.face_merged) {
      throw new Refused('This unnamed person is no longer available', {
        eid: id,
      })
    }
    if (!target || !active(target, held, pending)) {
      throw new Refused('Choose a different active person', { eid: id })
    }
    targets.set(id, target)
  }
  return targets
}

let tag = (
  patch: Bundle,
  held: Rows,
  pending: Rows,
  by: string | null | undefined,
) => {
  let face = patch.entity.eid
  let to = person(patch)
  if (!by) throw new Refused('Sign in to confirm or remove a face tag')
  if (!(pending.get(face)?.face ?? held.get(face)?.face)) {
    throw new Refused('No detected face at that address', { eid: face })
  }
  if (patch.identified !== null && (!to || !active(to, held, pending))) {
    throw new Refused('No such active person in this app', {
      eid: face,
      comp: 'identified',
      prop: 'person',
    })
  }
  return { face, to, by }
}

let assign = (
  tx: Tx,
  batch: Bundle[],
  held: Rows,
  pending: Rows,
  targets: Map<string, string>,
  members: Bundle[],
) => {
  let moves: Move[] = []
  let removed: string[] = []
  let rejected: Bundle[] = []
  let remaining = new Map(members.map((row) => [row.entity.eid, person(row)!]))
  let writer = writers(batch)
  let at = new Date().toISOString()
  let promoted = (face: string, from: string, to: string, by: string) => {
    let original = remaining.get(face)
    let sample = aspect(held.get(from), 'face_group')?.sample
    let named = !held.get(to)?.face_group && !pending.get(to)?.face_group
    return original && named && sample === face
      ? { person: to, by, at, score: null }
      : { person: to }
  }
  let result = batch.map((patch) => {
    if (!Object.hasOwn(patch, 'identified')) return patch
    let { face, to, by } = tag(
      patch,
      held,
      pending,
      writer(patch.entity.eid).by,
    )
    let row = held.get(face)
    let from = person(row)
    if (from != to) moves.push({ face, from, to })
    if (from && to && targets.get(from) === to) {
      let change = aspect(row, 'identified')?.score != null
        ? promoted(face, from, to, by)
        : { person: to }
      remaining.delete(face)
      return { ...patch, identified: change }
    }
    remaining.delete(face)
    if (!to && from) removed.push(face)
    if (row) {
      rejected.push(
        ...rejectAutomatic(row, to, !!from && !!held.get(from)?.face_group),
      )
    }
    return {
      ...patch,
      identified: to ? { person: to, by, at, score: null } : null,
    }
  })
  for (let [face, from] of remaining) {
    let to = targets.get(from)!
    moves.push({ face, from, to })
    result.push({ entity: { eid: face }, identified: { person: to } })
  }
  result.push(...rejected)
  let reviews = removed.length
    ? tx.read(line`.face_review.face=${removed} .completed`)
    : []
  return after(reviews, (rows) => {
    result.push(...rows.map(({ entity }) => ({ entity, completed: null })))
    return after(sampleGroups(tx, held, pending, moves), (samples) => [
      ...result,
      ...samples,
    ])
  })
}

let changed = (tx: Tx, batch: Bundle[], tags: Bundle[], merges: Bundle[]) => {
  let pending = new Map(composed(batch).map((row) => [row.entity.eid, row]))
  let ids = new Set<string>()
  for (let row of [...tags, ...merges]) {
    ids.add(row.entity.eid)
    let target = person(row) ?? person(row, 'face_merged')
    if (target) ids.add(target)
  }
  let reached = tx.get([...ids], [
    'face',
    'identified',
    'face_group',
    'face_merged',
  ])
  return after(reached, (rows) => {
    let held = new Map(
      rows.filter((row) => !dead(row)).map((row) => [row.entity.eid, row]),
    )
    let targets = merging(merges, held, pending)
    let from = [...targets.keys()]
    let previous = [
      ...new Set(tags.flatMap((row) => {
        let id = person(held.get(row.entity.eid))
        return id && !ids.has(id) ? [id] : []
      })),
    ]
    let old = previous.length
      ? tx.get(previous, ['face_group', 'face_merged'])
      : []
    let members = from.length
      ? tx.read(
        line`.identified.person=${from} .face .fields=identified.person`,
      )
      : []
    return after(old, (prior) => {
      for (let row of prior) held.set(row.entity.eid, row)
      return after(
        members,
        (rows) => assign(tx, batch, held, pending, targets, rows),
      )
    })
  })
}

// Matching reads the index before it commits. A photo can be set aside in
// between, so check the photo again in the transaction that saves the tag.
let availableMatches = (tx: Tx, batch: Bundle[]) => {
  let matches = batch.filter((row) =>
    row.$was?.face_embedded &&
    typeof aspect(row, 'identified')?.score == 'number'
  )
  if (!matches.length) return batch
  return after(
    tx.get(matches.map(({ entity }) => entity.eid), ['face']),
    (faces) => {
      let photos = new Map(faces.flatMap((row) => {
        let photo = aspect(row, 'face')?.photo
        return typeof photo == 'string' ? [[row.entity.eid, photo]] : []
      }))
      let ids = [...new Set(photos.values())]
      if (!ids.length) return batch
      return after(tx.get(ids, ['faces_set_aside']), (rows) => {
        let marked = new Set(
          rows.filter((row) => row.faces_set_aside).map(({ entity }) =>
            entity.eid
          ),
        )
        for (let patch of batch) {
          if (patch.faces_set_aside) marked.add(patch.entity.eid)
          if (patch.faces_set_aside === null) marked.delete(patch.entity.eid)
        }
        return batch.filter((row) => {
          let photo = photos.get(row.entity.eid)
          return !photo || !marked.has(photo) || !matches.includes(row)
        })
      })
    },
  )
}

/** A face tag or group merge is an ordinary write. Keep reviewer attribution,
 * automatic-match corrections and group membership in the same transaction. */
export let plugins = (): Plugin[] => [{
  name: '@yaks/face/identification',
  admission: () => true,
  hooks: {
    precondition: hook(
      ['identified', 'face_merged'],
      (batch, tx, _error, context) => {
        if (context?.trusted) return availableMatches(tx, batch)
        let tags = batch.filter((row) => Object.hasOwn(row, 'identified'))
        let merges = batch.filter((row) => row.face_merged)
        return tags.length || merges.length
          ? changed(tx, batch, tags, merges)
          : batch
      },
    ),
  },
}]
