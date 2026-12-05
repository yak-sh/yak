import { holding } from '@yaks/blob'
import { type Clock, system } from '@yaks/fp'
import { commitParts } from './commit.ts'
import { concat } from './oid.ts'
import type { Kind } from './oid.ts'
import type { Obj } from './pack.ts'
import { DIR, type Entry, treeEntries } from './tree.ts'
import type { Objects } from './objects.ts'
import { RECEIVE, type Ref, type Refs } from './http.ts'
import { FLUSH, mark, pkt, read as packets } from './pkt.ts'
import { BadPush, PACK_LIMIT, type ReadObject, unpack } from './unpack.ts'

export let ZERO: string = '0'.repeat(40)

export type Update = { name: string; before: string | null; after: string }
export type Push = {
  update: Update
  objects: Map<string, Obj>
  read: ReadObject
  /** what an object is, answered without reading it where a pushed or
   * replaced tree names it */
  kind: (id: string) => Promise<Kind | undefined>
}
export type Receiver = {
  branch: string
  base?: string
  accept: (push: Push) => Promise<void>
  /** a stage of receiving, on the host's clock */
  time?: <T>(stage: string, work: () => Promise<T>) => Promise<T>
  /** How long the host can wait for the final report before sending the
   * unpack status and streaming the rest. Called after pack validation. */
  streamAfter?: () => { ms: number; clock?: Clock } | undefined
}

let text = new TextDecoder()
let git = (type: string, body: Uint8Array<ArrayBuffer> | ReadableStream) =>
  new Response(body, {
    headers: {
      'content-type': `application/x-git-receive-pack-${type}`,
      'cache-control': 'no-cache, no-store',
    },
  })

/** The answer to `GET <repo>/info/refs?service=git-receive-pack`. `listed`
 * hears the refs it advertised, as a host warms what the push will read. */
export let advertiseReceive = async (
  refs: Refs,
  listed: (refs: Ref[]) => void = () => {},
): Promise<Response> => {
  let current = await refs.list()
  listed(current)
  return advertised(current)
}

let advertised = (listed: Ref[]) => {
  if (!listed.length) listed = [{ name: 'capabilities^{}', oid: ZERO }]
  return git(
    'advertisement',
    concat([
      pkt(`# service=${RECEIVE}\n`),
      mark(FLUSH),
      ...listed.map(({ name, oid }, i) =>
        pkt(
          `${oid} ${name}${
            i
              ? ''
              : '\0report-status ofs-delta no-thin object-format=sha1 agent=yaks'
          }\n`,
        )
      ),
      mark(FLUSH),
    ]),
  )
}

let request = (bytes: Uint8Array) => {
  let at = 0
  let commands: string[] = []
  for (;;) {
    let length = text.decode(bytes.subarray(at, at + 4))
    if (!/^[0-9a-f]{4}$/.test(length)) {
      throw new BadPush('invalid command framing')
    }
    if (length == '0000') return { commands, pack: bytes.subarray(at + 4) }
    let end = at + parseInt(length, 16)
    if (end <= at + 4 || end > bytes.length || commands.length >= 100) {
      throw new BadPush('invalid command list')
    }
    let [line] = packets(bytes.subarray(at, end))
    commands.push((line as string).split('\0', 1)[0])
    at = end
  }
}

let id = '[0-9a-f]{40}'
let command = new RegExp(`^(${id}) (${id}) (refs/[^\\s\\x00-\\x1f\\x7f]+)$`)
let lineOf = (line: string): Update => {
  let parsed = command.exec(line)
  if (!parsed) throw new BadPush('invalid ref update')
  let [, before, after, name] = parsed
  return { before: before == ZERO ? null : before, after, name }
}

let safe = (s: string) => s.replace(/[\r\n\0]/g, ' ').slice(0, 4000)
let unpackStatus = (status: string) => pkt(`unpack ${safe(status)}\n`)
let refStatus = (updates: Update[], reason = '') =>
  concat([
    ...updates.map(({ name }) =>
      pkt(reason ? `ng ${name} ${safe(reason)}\n` : `ok ${name}\n`)
    ),
    mark(FLUSH),
  ])
let result = (updates: Update[], reason = '', unpacked = 'ok') =>
  git('result', concat([unpackStatus(unpacked), refStatus(updates, reason)]))

let reporting = async (
  status: Promise<Uint8Array<ArrayBuffer>>,
  after: ReturnType<NonNullable<Receiver['streamAfter']>>,
) => {
  let first = unpackStatus('ok')
  if (!after) return git('result', concat([first, await status]))
  let time = after.clock ?? system
  let pending = Promise.withResolvers<null>()
  let cancel = time.after(after.ms, () => pending.resolve(null))
  let rest = await Promise.race([status, pending.promise]).finally(cancel)
  if (rest) return git('result', concat([first, rest]))
  let reading = true
  return git(
    'result',
    new ReadableStream<Uint8Array>({
      start: (out) => out.enqueue(first),
      pull: async (out) => {
        let last = await status
        if (!reading) return
        out.enqueue(last)
        out.close()
      },
      cancel: () => {
        reading = false
      },
    }),
  )
}

// The trees and commits of the pushes this isolate took lately, by id: the
// trees the next push replaces are nearly always the last one's, and an
// object's id names its bytes, so they are read from here before the store.
// Values only, never a promise, and at most RECENT bytes, oldest out first.
let RECENT = 4 * 1024 ** 2
let recent = new Map<string, Obj>()
let recentBytes = 0
let remember = (pushed: ReadonlyMap<string, Obj>) => {
  for (let [id, object] of pushed) {
    if (object.type == 'blob' || object.bytes.length > RECENT / 8) continue
    if (recent.has(id)) recent.delete(id)
    else recentBytes += object.bytes.length
    recent.set(id, object)
  }
  for (let [id, object] of recent) {
    if (recentBytes <= RECENT) break
    recent.delete(id)
    recentBytes -= object.bytes.length
  }
}

// The trees under a root a push reads ahead of what it replaced, at most.
let WARM = 16

/** Reads into this isolate's memory what a push onto `refs` reads first, a
 * level at a time: each tip's commit, its root tree, and the trees directly
 * in that (a space's `apps`). The client builds its pack between the
 * advertisement and its push, which a host spends on these. */
export let warm = async (refs: Ref[], objects: Objects): Promise<void> => {
  let level = async (ids: string[]) => {
    let wanted = [...new Set(ids)].filter((id) => !recent.has(id))
    let got = new Map<string, Obj>()
    let i = 0
    if (wanted.length) {
      for await (let object of objects.read(wanted)) {
        got.set(wanted[i++], object)
      }
    }
    remember(got)
    return ids.flatMap((id) => recent.get(id) ?? got.get(id) ?? [])
  }
  let commits = await level(
    refs.map((ref) => ref.oid).filter((oid) => oid != ZERO),
  )
  let roots = await level(commits.map((c) => commitParts(c.bytes).tree))
  await level(
    roots.flatMap((root) =>
      treeEntries(root.bytes).filter((e) => e.mode == DIR).slice(0, WARM)
        .map((e) => e.oid)
    ),
  )
}

// What a push may name without carrying: an object the repository holds
// that its refs reach, so a push can't borrow an object of somebody else's
// repository from the store every repository shares. Nearly every such object
// sits where it was, in the tree the push's own tree replaced at the same
// path, so those trees are read first, a level at a time, and their entries
// are the proof (`beside`). Only an object found nowhere near is looked for
// in the tips' whole snapshots, then in their history. Each object is read
// once, however many times it is asked for. What a proven object names is
// proven as soon as that object is read, without waiting for the rest of the
// walk: a push's changes read the replaced trees from the top, a level at a
// time, while the walk goes on below them.
let retained = (
  refs: Ref[],
  objects: Objects,
  pushed: () => Map<string, Obj> | undefined,
) => {
  let accessible: Promise<Set<string>> | undefined
  let snapshots: Promise<Set<string>> | undefined
  let near: Promise<Map<string, Kind>> | undefined
  let got = new Map<string, Promise<Obj | undefined>>()
  let roots = new Set(refs.map((r) => r.oid))
  // Every id an object read here names: each was proven before it was read.
  let named = new Set<string>()
  let load = (id: string) => {
    let one = got.get(id)
    if (!one) {
      let kept = recent.get(id)
      one = (kept ? Promise.resolve(kept) : (async () => {
        for await (let object of objects.read([id])) return object
      })()).then((object) => {
        if (object) { for (let link of links(object)) named.add(link) }
        return object
      })
      got.set(id, one)
    }
    return one
  }
  let nearby = () => {
    let all = pushed()
    if (!all) return undefined
    return near ??= beside(all, roots, (ids) => Promise.all(ids.map(load)))
  }
  let proven = async (id: string) => {
    if (roots.has(id) || named.has(id)) return true
    if ((await nearby())?.has(id)) return true
    snapshots ??= objects.snapshots?.([...roots]).then((ids) => new Set(ids))
    if ((await snapshots)?.has(id)) return true
    accessible ??= objects.reach([...roots]).then((ids) => new Set(ids))
    return (await accessible).has(id)
  }
  let read: ReadObject = async (id) => {
    if (await proven(id)) return await load(id)
  }
  // What an object is, from the tree that names it where one does, without
  // reading the object.
  let kind = async (id: string): Promise<Kind | undefined> =>
    (await nearby())?.get(id) ?? (await read(id))?.type
  return { read, kind }
}

// The ids a commit or a tree names: its tree and parents, or its entries.
let links = (object: Obj): string[] => {
  if (object.type == 'tree') return treeEntries(object.bytes).map((e) => e.oid)
  if (object.type != 'commit') return []
  let { tree, parents } = commitParts(object.bytes)
  return [tree, ...parents]
}

// Every object named by a tree a push replaced, and what each is: the trees of
// the pushed commits' parents the refs reach, and below them each tree the
// push replaced with one of its own at the same name.
let beside = async (
  pushed: Map<string, Obj>,
  roots: Set<string>,
  load: (ids: string[]) => Promise<(Obj | undefined)[]>,
): Promise<Map<string, Kind>> => {
  let near = new Map<string, Kind>()
  let parts = (obj: Obj) => {
    try {
      return commitParts(obj.bytes)
    } catch {
      throw new BadPush('invalid commit body')
    }
  }
  let commits = [...pushed.values()].filter((o) => o.type == 'commit')
    .map(parts)
  let outside = [
    ...new Set(
      commits.flatMap((c) => c.parents).filter((p) =>
        !pushed.has(p) && roots.has(p)
      ),
    ),
  ]
  let held = new Map<string, Obj | undefined>()
  let fetched = async (ids: string[]) => {
    let wanted = [...new Set(ids)].filter((id) =>
      !pushed.has(id) && !held.has(id)
    )
    let found = await load(wanted)
    wanted.forEach((id, i) => held.set(id, found[i]))
  }
  let get = (id: string) => pushed.get(id) ?? held.get(id)
  await fetched(outside)
  let pairs: [string, string][] = []
  for (let { tree, parents } of commits) {
    for (let parent of parents) {
      let body = get(parent)
      if (body?.type != 'commit') continue
      let was = parts(body).tree
      near.set(was, 'tree')
      pairs.push([tree, was])
    }
  }
  while (pairs.length) {
    await fetched(pairs.map(([, was]) => was))
    let next: [string, string][] = []
    for (let [now, was] of pairs) {
      let old = get(was)
      if (old?.type != 'tree') continue
      let byName = new Map<string, Entry>()
      for (let entry of treeEntries(old.bytes)) {
        near.set(entry.oid, entry.mode == DIR ? 'tree' : 'blob')
        byName.set(entry.name, entry)
      }
      let fresh = pushed.get(now)
      if (fresh?.type != 'tree' || now == was) continue
      for (let entry of treeEntries(fresh.bytes)) {
        let prior = byName.get(entry.name)
        if (
          entry.mode == DIR && prior?.mode == DIR && prior.oid != entry.oid &&
          pushed.has(entry.oid)
        ) next.push([entry.oid, prior.oid])
      }
    }
    pairs = next
  }
  return near
}

let advances = async (update: Update, read: ReadObject) => {
  let next = [update.after]
  let seen = new Set<string>()
  for (let oid of next) {
    if (seen.has(oid)) continue
    seen.add(oid)
    // The branch's own tip is a stored commit: reaching it needs no read.
    if (oid == update.before) return
    let commit = await read(oid)
    if (commit?.type != 'commit') throw new BadPush(`missing commit ${oid}`)
    if (!update.before) return
    try {
      next.push(...commitParts(commit.bytes).parents)
    } catch {
      throw new BadPush('invalid commit body')
    }
  }
  throw new BadPush('non-fast-forward; pull before pushing again')
}

/** Receive one ref update over smart HTTP. The host advances its guarded ref
 * only after the associated write succeeds. */
export let receivePack = async (
  req: Request,
  refs: Refs,
  objects: Objects,
  receiver: Receiver,
): Promise<Response> => {
  if (req.method != 'POST') return new Response(null, { status: 405 })
  if (
    req.headers.get('content-type')?.split(';', 1)[0] !=
      'application/x-git-receive-pack-request'
  ) {
    return new Response(null, { status: 415 })
  }
  let updates: Update[] = []
  let phase = 'unpack'
  try {
    let input = req.body ?? new Blob([]).stream()
    if (req.headers.get('content-encoding') == 'gzip') {
      input = input.pipeThrough(new DecompressionStream('gzip'))
    }
    let body = await holding({ stream: input }, PACK_LIMIT).catch((error) => {
      if (
        error instanceof TypeError &&
        req.headers.get('content-encoding') == 'gzip'
      ) {
        throw new BadPush('invalid compressed push request')
      }
      throw error
    })
    if (!(body instanceof Uint8Array)) {
      await body.stream.cancel()
      return new Response('git: push exceeds size limit\n', { status: 413 })
    }
    let { commands, pack } = request(body)
    updates = commands.map(lineOf)
    phase = 'ref'
    let [update] = updates
    if (!update) return result([], '', 'missing ref update')
    if (updates.length != 1 || update.name != receiver.branch) {
      throw new BadPush(`push to ${receiver.branch}`)
    }
    if (update.after == ZERO) {
      throw new BadPush('deleting the branch is not supported')
    }
    let listed = await refs.list()
    if (
      (listed.find((r) => r.name == update.name)?.oid ?? null) != update.before
    ) {
      throw new BadPush('branch moved; pull before pushing again')
    }
    if (update.before == update.after) return result(updates)
    let time = receiver.time ?? ((_, work) => work())
    let pushed: Map<string, Obj> | undefined
    let existing = retained(listed, objects, () => pushed)
    phase = 'unpack'
    pushed = pack.length
      ? await time('unpack', () => unpack(pack, existing.read))
      : new Map<string, Obj>()
    let held = pushed
    let read: ReadObject = async (oid) =>
      held.get(oid) ?? await existing.read(oid)
    let kind = async (oid: string) =>
      held.get(oid)?.type ?? await existing.kind(oid)
    phase = 'ref'
    await time('advances', async () => {
      await advances(update, read)
      let base = listed.find((r) => r.name == receiver.base)?.oid
      if (base && base != update.before) {
        await advances({ ...update, before: base }, read)
      }
    })
    let status = receiver.accept({ update, objects: held, read, kind }).then(
      () => (remember(held), refStatus(updates)),
      (error) => {
        if (!(error instanceof BadPush)) throw error
        return refStatus(updates, error.message)
      },
    )
    return await reporting(status, receiver.streamAfter?.())
  } catch (e) {
    if (!(e instanceof BadPush)) throw e
    return result(updates, e.message, phase == 'unpack' ? e.message : 'ok')
  }
}

export { BadPush } from './unpack.ts'
export { carriedOf, importPush } from './import.ts'
export {
  namesAt,
  projectCommit,
  pushChanges,
  pushedCommits,
} from './project.ts'
