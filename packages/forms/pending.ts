import {
  createElement as h,
  type JSX,
  useEffect,
  useRef,
  useState,
} from 'react'
import {
  type UploadBundle,
  uploadProgress,
  type UploadQueue,
} from '@yaks/client/uploads'
import { caught } from '@yaks/client/caught'
import { mint } from '@yaks/graph/identity'
import { Button, Notice } from '@yaks/ui'
import {
  type Drafts,
  type Path,
  putValue,
  useDraft,
  useDrafts,
  type Values,
} from '@yaks/ux'
import { type FileOptions, fileQueue } from './file.ts'

export type Pending = {
  add: (path: Path, file: File) => void
  uploading: (path: Path) => boolean
  sent: () => void
  notice: JSX.Element[]
}

type Props = {
  at: string
  place: string
  drafts?: Drafts
  files?: FileOptions
  initial: Values
  render: (pending?: Pending) => JSX.Element
}

type Choice = { path: string; file: File }

/** Only the draft's owner can reopen its queue. Keep bytes in this browser,
 * and put the receipt in the answer before releasing it from the queue. */
export let FileAnswers = (
  { at, place, drafts: supplied, files, initial, render }: Props,
): JSX.Element => {
  let drafts = useDrafts(supplied)
  let key = place + '/files'
  let owner = useDraft(key, drafts)
  let [rows, show] = useState<UploadBundle[]>([])
  let [restored, ready] = useState('')
  let [saving, save] = useState<Choice>()
  let [issue, say] = useState('')
  let queue = useRef<UploadQueue | undefined>(undefined)
  let failed = (error: unknown) => {
    caught(error, 'keeping a form file on this device')
    say(
      'Couldn’t save the file on this device. Your other answers are unchanged. Check browser storage and choose the file again.',
    )
  }

  useEffect(() => {
    show([])
    if (!owner) return
    let q = queue.current = fileQueue(at, owner, files)
    let watch = q.watch()
    let finished = new Set<string>()
    let receive = (rows: UploadBundle[]) => {
      if (drafts.text(key) != owner || queue.current !== q) return
      show(rows)
      for (let { entity: { eid }, upload, upload_result } of rows) {
        if (!upload_result || finished.has(eid)) continue
        let answered = drafts.text(place)
        let values = answered ? JSON.parse(answered) : initial
        let next = putValue(values, JSON.parse(upload.path), upload_result.blob)
        drafts.type(place, JSON.stringify(next))
        finished.add(eid)
        void q.cancel(eid).catch((error) =>
          caught(error, 'clearing a form file receipt')
        )
      }
    }
    watch.subscribe(receive)
    void q.ready.then(() => {
      if (queue.current !== q) return
      receive(watch.value)
      ready(owner)
    }, () => {
      if (queue.current === q) {
        ready(owner)
        say(
          'Can’t read files saved on this device. Check browser storage and reopen the form.',
        )
      }
    })
    return () => {
      queue.current = undefined
      watch.close()
      q.close()
    }
  }, [at, owner, drafts])

  useEffect(() => {
    let q = queue.current
    if (!saving || !q) return
    void q.add([saving]).catch((error) => {
      if (queue.current === q) failed(error)
    }).finally(() => save(undefined))
  }, [saving])

  let restoring = !!owner && owner != restored
  let current = owner && !restoring ? rows : []
  let uploading = (path: Path) =>
    !!saving || restoring || current.some(({ upload, upload_result }) => {
      if (upload_result) return false
      let target = JSON.parse(upload.path)
      return path.every((part, index) => target[index] === part)
    })
  let add = (path: Path, file: File) => {
    if (uploading(path)) return
    say('')
    if (!owner) drafts.type(key, mint())
    save({ path: JSON.stringify(path), file })
  }
  let notice = current.flatMap((row) => {
    let q = queue.current
    if (!q || row.upload_result) return []
    let eid = row.entity.eid
    let { message } = uploadProgress(row, q.online)
    return [
      h(
        Notice,
        { key: eid, role: 'status' },
        row.upload.name + ' — ' + message + ' ',
        row.upload_failed && !row.upload_failed.missing &&
          h(Button, {
            type: 'button',
            onClick: () => void q.retry(eid).catch(failed),
          }, 'Retry'),
        h(Button, {
          type: 'button',
          onClick: () => void q.cancel(eid).catch(failed),
        }, 'Cancel upload'),
      ),
    ]
  })
  if (saving || restoring) {
    notice.push(
      h(
        Notice,
        { key: 'saving', role: 'status' },
        saving
          ? 'Saving the file on this device…'
          : 'Checking for files saved on this device…',
      ),
    )
  }
  if (issue) {
    notice.push(
      h(Notice, { key: 'issue', role: 'alert', mod: 'negative' }, issue),
    )
  }
  let sent = () => {
    if (owner && drafts.text(key) == owner && !drafts.text(place)) {
      drafts.spend(key)
    }
  }
  return render({ add, uploading, notice, sent })
}
