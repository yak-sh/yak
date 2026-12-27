// GitHub stores receipts and roots as small JSON files. A commit on the
// expected head appends the receipt and advances its tail in one operation.
import { collect } from './streams.ts'
import type { Receipt, Witness } from './exclusions.ts'
import type { Anchor, Root } from './types.ts'
import { same } from './objects.ts'

export type GitHub = { repository: string; branch: string }
export type GitHubHost = {
  key(): string | Promise<string>
  fetch?: typeof fetch
}

let API = 'https://api.github.com/graphql'
let MAX_REPLY = 64 * 1024
let TIMEOUT = 15_000
let OID = /^[0-9a-f]{40}$/
let HEAD = `query($owner:String!,$name:String!,$ref:String!){
  repository(owner:$owner,name:$name){ref(qualifiedName:$ref){target{oid}}}
}`
let READ = `query($owner:String!,$name:String!,$at:String!){
  repository(owner:$owner,name:$name){object(expression:$at){
    __typename ... on Blob{text isTruncated}
  }}
}`
let HOLDS = `query($owner:String!,$name:String!,$ref:String!,$at:String!){
  repository(owner:$owner,name:$name){
    ref(qualifiedName:$ref){target{oid}} object(expression:$at){__typename}
  }
}`
// Compares from the branch to a commit, so BEHIND is a commit in its history.
let COMPARE = `query($owner:String!,$name:String!,$ref:String!,$at:String!){
  repository(owner:$owner,name:$name){
    ref(qualifiedName:$ref){target{oid} compare(headRef:$at){status}}
  }
}`
let COMMIT = `mutation($input:CreateCommitOnBranchInput!){
  createCommitOnBranch(input:$input){commit{oid}}
}`

type Reply = {
  repository?: {
    ref?: {
      target?: { oid?: string }
      compare?: { status?: string } | null
    } | null
    object?: { __typename: string; text?: string; isTruncated?: boolean } | null
  }
  createCommitOnBranch?: { commit?: { oid?: string } }
}

let repo = ({ repository, branch }: GitHub, host: GitHubHost) => {
  let [owner, name, extra] = repository.split('/')
  if (!owner || !name || extra !== undefined || !branch) {
    throw new Error('a GitHub witness needs a repository and branch')
  }
  let fetch = host.fetch ?? globalThis.fetch
  let ask = async (query: string, variables: object): Promise<Reply> => {
    let key = await host.key()
    let res = await fetch(API, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
        'user-agent': 'yaks-backup',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT),
      body: JSON.stringify({ query, variables }),
    }).catch(() => {
      throw new Error('no answer from the GitHub backup witness')
    })
    if (!res.ok) {
      await res.body?.cancel()
      throw new Error(`GitHub backup witness returned HTTP ${res.status}`)
    }
    let reply = await decoded(res)
    if (reply.errors?.length || !reply.data) {
      throw new Error('GitHub refused a backup witness request')
    }
    return reply.data
  }
  return {
    head: async () => {
      let { repository } = await ask(HEAD, {
        owner,
        name,
        ref: `refs/heads/${branch}`,
      })
      return oid(repository?.ref?.target?.oid)
    },
    // A commit GitHub no longer has can't be compared, so it is looked up
    // first; a failed comparison then throws instead of reading as a rewind.
    since: async (at: string): Promise<{ head?: string; holds: boolean }> => {
      let asked = { owner, name, ref: `refs/heads/${branch}`, at }
      let { repository } = await ask(HOLDS, asked)
      if (repository?.ref === null) return { holds: false }
      if (repository?.object === null) {
        return { head: oid(repository.ref?.target?.oid), holds: false }
      }
      let { repository: compared } = await ask(COMPARE, asked)
      if (compared?.ref === null) return { holds: false }
      let head = oid(compared?.ref?.target?.oid)
      let status = compared?.ref?.compare?.status
      if (status == 'IDENTICAL' || status == 'BEHIND') {
        return { head, holds: true }
      }
      if (status == 'AHEAD' || status == 'DIVERGED') {
        return { head, holds: false }
      }
      throw new Error('GitHub did not compare the backup witness branch')
    },
    read: async (head: string, path: string): Promise<unknown> => {
      let { repository } = await ask(READ, {
        owner,
        name,
        at: `${head}:${path}`,
      })
      let file = repository?.object
      if (file === null) return undefined
      if (
        file?.__typename != 'Blob' || file.isTruncated !== false ||
        typeof file.text != 'string'
      ) {
        throw new Error('invalid GitHub backup witness file')
      }
      return JSON.parse(file.text)
    },
    commit: async (head: string, files: Record<string, unknown>) => {
      let { createCommitOnBranch } = await ask(COMMIT, {
        input: {
          branch: { repositoryNameWithOwner: repository, branchName: branch },
          expectedHeadOid: head,
          message: { headline: 'Record backup evidence' },
          fileChanges: {
            additions: Object.entries(files).map(([path, value]) => ({
              path,
              contents: encoded(value),
            })),
          },
        },
      })
      oid(createCommitOnBranch?.commit?.oid)
    },
  }
}

let oid = (value?: string) => {
  if (typeof value != 'string' || !OID.test(value)) {
    throw new Error('GitHub backup witness did not name a commit')
  }
  return value
}
let decoded = async (
  res: Response,
): Promise<{ data?: Reply; errors?: unknown[] }> => {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(
      res.body ? await collect(res.body, MAX_REPLY) : undefined,
    ))
  } catch {
    throw new Error('invalid GitHub backup witness reply')
  }
}
let encoded = (value: unknown) => {
  let bytes = new TextEncoder().encode(JSON.stringify(value) + '\n')
  if (bytes.length > 4096) {
    throw new Error('GitHub backup witness record is too large')
  }
  return btoa(String.fromCharCode(...bytes))
}
let rootOf = (root: Partial<Root> | null | undefined): Root => {
  let { name, version, digest } = root ?? {}
  if (
    typeof name != 'string' || !name || typeof version != 'string' ||
    !version ||
    typeof digest != 'string' || !/^[0-9a-f]{64}$/.test(digest)
  ) {
    throw new Error('invalid GitHub backup witness root')
  }
  return { name, version, digest }
}
let count = (value: unknown): value is number =>
  typeof value == 'number' && Number.isSafeInteger(value) && value >= 0
let receiptOf = (value: unknown, seq: number): Receipt => {
  let r = value as Partial<Receipt> | undefined
  if (
    !count(seq) || !seq || r?.seq !== seq || typeof r.id != 'string' || !r.id
  ) {
    throw new Error('invalid GitHub backup witness receipt')
  }
  return { seq, id: r.id, root: rootOf(r.root) }
}
let ledgerAt = (ledger: string) =>
  `erasures/ledger-${encodeURIComponent(ledger)}`
let tailAt = (ledger: string) => `${ledgerAt(ledger)}/through.json`
let receiptAt = (ledger: string, seq: number) =>
  `${ledgerAt(ledger)}/${seq}.json`
let rootAt = (run: string) => `roots/run-${encodeURIComponent(run)}.json`

type Repo = ReturnType<typeof repo>
let tail = async (repo: Repo, head: string, ledger: string) => {
  let n = await repo.read(head, tailAt(ledger))
  if (n === undefined) return 0
  if (!count(n)) throw new Error('invalid GitHub backup witness tail')
  return n
}
let found = async (repo: Repo, head: string, ledger: string, seq: number) => {
  let value = await repo.read(head, receiptAt(ledger, seq))
  return value === undefined ? undefined : receiptOf(value, seq)
}

// Re-read after every refused or lost answer, including the last one. Only
// try a new write when the branch actually advanced and the file is still due.
let append = async (
  repo: Repo,
  plan: (head: string) => Promise<Record<string, unknown> | undefined>,
) => {
  let head = await repo.head()
  for (let tries = 0;; tries++) {
    let files = await plan(head)
    if (!files) return
    if (tries == 3) throw new Error('GitHub backup witness branch kept moving')
    try {
      await repo.commit(head, files)
      return
    } catch (error) {
      let before = head
      head = await repo.head()
      if (head == before) {
        if (await plan(head)) throw error
        return
      }
    }
  }
}

/** A branch as it stands. `head` and `through` are absent when the branch is
 * gone, and `holds` is whether its history contains the commit asked about. */
export type Standing = { head?: string; through?: number; holds: boolean }

/** The receipt witness and per-run root anchors in one GitHub repository. */
export let github = (at: GitHub, host: GitHubHost): {
  exclusions: Witness
  anchor(run: string): Anchor
  /** the branch's head and a ledger's tail at it, and whether its history
   * still holds `last` */
  standing(ledger: string, last?: string): Promise<Standing>
} => {
  let r = repo(at, host)
  return {
    standing: async (ledger, last) => {
      let { head, holds } = last
        ? await r.since(last)
        : { head: await r.head(), holds: true }
      return head
        ? { head, holds, through: await tail(r, head, ledger) }
        : { holds }
    },
    exclusions: {
      through: async (ledger) => await tail(r, await r.head(), ledger),
      get: async (ledger, seq) => await found(r, await r.head(), ledger, seq),
      record: (ledger, value) => {
        let receipt = receiptOf(value, value.seq)
        return append(r, async (head) => {
          let through = await tail(r, head, ledger)
          let old = await found(r, head, ledger, receipt.seq)
          if (receipt.seq <= through && old?.id === receipt.id) return
          if (old || receipt.seq != through + 1) {
            throw new Error(
              'GitHub backup witness receipt is not the next sequence or a repeat',
            )
          }
          return {
            [tailAt(ledger)]: receipt.seq,
            [receiptAt(ledger, receipt.seq)]: receipt,
          }
        })
      },
    },
    anchor: (run) => {
      let path = rootAt(run)
      let read = async (head: string) => {
        let value = await r.read(head, path)
        return value === undefined ? undefined : rootOf(value as Root)
      }
      return {
        read: async () => await read(await r.head()),
        record: (value) => {
          let root = rootOf(value)
          return append(r, async (head) => {
            let old = await read(head)
            if (!old) return { [path]: root }
            if (!same(old, root)) {
              throw new Error(
                'GitHub backup witness already holds another root for this run',
              )
            }
          })
        },
      }
    },
  }
}
