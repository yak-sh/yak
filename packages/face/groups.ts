import { type Bundle, type Comp, type Graph } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import { derivedEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import { line } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'
import type { Access, FaceStore } from './tools.ts'
import { canonicalFace } from './copies.ts'

let comp = (row: Bundle | undefined, name: string) =>
  row?.[name] as Comp | undefined

let editor = (at: FaceStore) => {
  if (!at.person) throw new CallError('person', 'Sign in to confirm faces')
  return at.person
}

let live = { face_merged: { person: null } }

/** Keep a group active across a concurrent merge and record the membership edit. */
export let touched = (person: Bundle, call: string): Bundle => ({
  entity: person.entity,
  face_group: { touched: call },
  $was: live,
})

/** Keep a usable representative when the group loses its displayed face. */
export let removeSample = async (
  graph: Graph,
  at: FaceStore,
  group: string,
  face: string,
  call: string,
): Promise<Bundle[]> => {
  let [row] = await graph.get([group], ['face_group', 'face_merged'], at.read)
  if (!row || row.face_merged || comp(row, 'face_group')?.sample != face) {
    return []
  }
  let [next] = await graph.read(
    line`.face .identified.person=${group} .entity.eid!=${face} .limit=1`,
    at.read,
  )
  return [{
    ...touched(row, call),
    face_group: { sample: next?.entity.eid ?? null, touched: call },
    $was: { ...live, face_group: { sample: token(face) } },
  }]
}

export let confirmGroup = async (
  call: Bundle,
  graph: Graph,
  access: Access,
) => {
  let { faces } = argsOf(call)
  let at = await access(call, graph), by = editor(at)
  let ids = [
    ...new Set(
      await Promise.all(
        (faces as string[]).map((face) => canonicalFace(graph, face, at.read)),
      ),
    ),
  ]
  if (!ids.length) throw new CallError('face', 'Choose faces to confirm')
  let group = derivedEid('face-group|' + call.entity.eid)
  let [held] = await graph.get([group], ['face_group', 'face_merged'], at.read)
  if (held?.face_group) return []
  let found = await graph.get(ids, ['face', 'identified'], at.read)
  if (
    found.length != ids.length ||
    found.some((row) => !row.face || row.identified)
  ) {
    throw new CallError('face', 'Choose faces that are still untagged')
  }
  let time = new Date().toISOString()
  return [
    {
      entity: { eid: group },
      face_group: { sample: ids[0], touched: call.entity.eid },
    },
    ...found.map((row): Bundle => ({
      entity: row.entity,
      identified: { person: group, by, at: time },
      $was: { identified: { person: null } },
    })),
  ]
}

let creation = (value: unknown): Comp | undefined => {
  if (value == null) return
  if (
    typeof value != 'object' || Array.isArray(value) ||
    !Object.keys(value).length ||
    Object.keys(value).some((name) =>
      name.startsWith('$') ||
      ['entity', 'face_group', 'face_merged'].includes(name)
    )
  ) {
    throw new CallError('person', 'Supply the new person’s app components')
  }
  return value as Comp
}

export let mergeGroup = async (call: Bundle, graph: Graph, access: Access) => {
  let args = argsOf(call),
    group = String(args.group),
    person = String(args.person)
  let at = await access(call, graph)
  let by = editor(at)
  if (group == person) {
    throw new CallError('person', 'Choose a different person')
  }
  let [[source], [target]] = await Promise.all([
    graph.get([group], ['face_group', 'face_merged'], at.read),
    graph.get([person], undefined, at.read),
  ])
  let from = comp(source, 'face_group')
  if (!from) throw new CallError('group', 'No such unnamed person')
  let merged = comp(source, 'face_merged')?.person
  if (merged == person) return []
  if (merged || target?.face_merged) {
    throw new CallError('group', 'This unnamed person has already been merged')
  }
  let make = creation(args.create)
  if (!target && !make) {
    throw new CallError(
      'person',
      'No such person in this app',
      "Pass an existing person's eid, or add create with the app's " +
        'components to make a new one at this eid.',
    )
  }
  if (target && make) {
    throw new CallError('person', 'That person already exists')
  }
  let faces = await graph.read(line`.identified.person=${group} .face`, at.read)
  return [
    {
      entity: { eid: group },
      face_merged: { person },
      $was: { ...live, face_group: { touched: token(from.touched) } },
    },
    ...faces.map((row): Bundle => ({
      entity: row.entity,
      identified: !target?.face_group && row.entity.eid === from.sample &&
          comp(row, 'identified')?.score != null
        ? { person, by, at: new Date().toISOString(), score: null }
        : { person },
      $was: { identified: { person: token(group) } },
    })),
    ...make ? [{ ...make, entity: { eid: person } }] : [],
    ...target?.face_group ? [touched(target, call.entity.eid)] : [],
  ]
}
