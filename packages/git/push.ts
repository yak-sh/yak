import { holding } from '@yaks/blob'
import { commitParts } from './commit.ts'
import { concat } from './oid.ts'
import type { Obj } from './pack.ts'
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
}
export type Receiver = {
  branch: string
  base?: string
  accept: (push: Push) => Promise<void>
}

let text = new TextDecoder()
let git = (type: string, body: Uint8Array<ArrayBuffer>) =>
  new Response(body, {
    headers: {
      'content-type': `application/x-git-receive-pack-${type}`,
      'cache-control': 'no-cache, no-store',
    },
  })

export let advertiseReceive = async (refs: Refs): Promise<Response> => {
  let listed = await refs.list()
  if (!listed.length) listed = [{ name: 'capabilities^{}', oid: ZERO }]
  return git(
    'advertisement',
    concat([
      pkt(`# service=${RECEIVE}\n`),
      mark(FLUSH),
      ...listed.map(({ name, oid }, i) =>
        pkt(
          `${oid} ${name}${
            i ? '' : '\0report-status ofs-delta object-format=sha1 agent=yaks'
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

let result = (updates: Update[], reason = '', unpacked = 'ok') => {
  let safe = (s: string) => s.replace(/[\r\n\0]/g, ' ').slice(0, 4000)
  return git(
    'result',
    concat([
      pkt(`unpack ${safe(unpacked)}\n`),
      ...updates.map(({ name }) =>
        pkt(reason ? `ng ${name} ${safe(reason)}\n` : `ok ${name}\n`)
      ),
      mark(FLUSH),
    ]),
  )
}

let retained = (refs: Ref[], objects: Objects): ReadObject => {
  let accessible: Promise<Set<string>> | undefined
  let snapshots: Promise<Set<string>> | undefined
  let roots = new Set(refs.map((r) => r.oid))
  return async (id) => {
    if (!roots.has(id)) {
      snapshots ??= objects.snapshots?.([...roots]).then((ids) => new Set(ids))
      if (!(await snapshots)?.has(id)) {
        accessible ??= objects.reach([...roots]).then((ids) => new Set(ids))
        if (!(await accessible).has(id)) return
      }
    }
    for await (let object of objects.read([id])) return object
  }
}

let advances = async (update: Update, read: ReadObject) => {
  let next = [update.after]
  let seen = new Set<string>()
  for (let oid of next) {
    if (seen.has(oid)) continue
    seen.add(oid)
    let commit = await read(oid)
    if (commit?.type != 'commit') throw new BadPush(`missing commit ${oid}`)
    if (!update.before || oid == update.before) return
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
    let existing = retained(listed, objects)
    phase = 'unpack'
    let pushed = pack.length
      ? await unpack(pack, existing)
      : new Map<string, Obj>()
    let read: ReadObject = async (oid) => pushed.get(oid) ?? await existing(oid)
    phase = 'ref'
    await advances(update, read)
    let base = listed.find((r) => r.name == receiver.base)?.oid
    if (base && base != update.before) {
      await advances({ ...update, before: base }, read)
    }
    await receiver.accept({ update, objects: pushed, read })
    return result(updates)
  } catch (e) {
    if (!(e instanceof BadPush)) throw e
    return result(updates, e.message, phase == 'unpack' ? e.message : 'ok')
  }
}

export { BadPush } from './unpack.ts'
export { importPush } from './import.ts'
export {
  namesAt,
  projectCommit,
  pushChanges,
  pushedCommits,
} from './project.ts'
