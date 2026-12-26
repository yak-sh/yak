// The words a page speaks: the page's kept deploy decides them, so a page of
// an older release is still answered in its own.
import { Refused } from '@yaks/graph/errors'
import type { Objects } from '@yaks/blob'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { storeName } from '@yaks/platform/names'
import { pins } from '@yaks/platform/versions'
import { sessionPackage, sessionStep } from '@yaks/session/lens'
import { ownSpeaks } from '@yaks/store/lenses'
import type { VocabDoc } from '@yaks/vocab'

// Only lens apps reach this lookup. A deploy's vocabulary bytes are immutable,
// so repeated API calls from the same page never re-read the directory or R2.
// A release records what its pages speak, so a page of one reads its row and
// no file; one made before that reads its vocabulary file from the bucket.
let kept = new Map<string, Record<string, number>>()
export let pageSpeaks = async (
  request: Request,
  dir: Directory,
  blobs: Objects,
  space: Space,
  app: App,
  readDoc: (source: string, file: string) => VocabDoc,
): Promise<Record<string, string>> => {
  let raw = request.headers.get('x-yak-version') ??
    (new URL(request.url).pathname.endsWith('/ws')
      ? new URL(request.url).searchParams.get('version')
      : null)
  if (raw == null) return {}
  let n = Number(raw)
  if (!/^[0-9]+$/.test(raw) || !Number.isSafeInteger(n)) {
    throw new Refused('invalid page version')
  }
  let key = `${app.eid}/${n}`
  let speaks = kept.get(key)
  if (!speaks) {
    let deploy = await dir.deployAt(app, n)
    if (!deploy) throw new Refused(`no kept page version ${n}`)
    speaks = deploy.speaks
    if (!speaks) {
      let file = ['vocab.yml', 'vocab.json'].find((f) => deploy.files[f])
      let doc: VocabDoc = {}
      if (file) {
        let bytes = await pins(blobs).get(deploy.files[file])
        if (!bytes) throw new Error(`no vocabulary for page version ${n}`)
        doc = readDoc(new TextDecoder().decode(bytes), file)
      }
      speaks = ownSpeaks(
        storeName(space, app),
        doc,
        deploy.lenses?.[sessionPackage] ?? 0,
      )
    }
    // An old vocabulary with no step still speaks the app's version zero.
    kept.set(key, speaks)
    if (kept.size > 128) kept.delete(kept.keys().next().value!)
  }
  let latest = { ...app.lenses, [sessionPackage]: sessionStep }
  if (
    Object.keys(latest).length == Object.keys(speaks).length &&
    Object.entries(latest).every(([pkg, version]) => speaks[pkg] === version)
  ) return {}
  return { 'x-yak-speaks': JSON.stringify(speaks) }
}
