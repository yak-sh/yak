import { createElement as h, type JSX } from 'react'
import { surface } from '@yaks/react/draw'
import { Button, Drop, Logo } from '@yaks/ui/parts'
import {
  type UploadBundle,
  uploadedBytes,
  type UploadInput,
  type UploadQueue,
} from '@yaks/client/uploads'
import { dropped } from './upload-files.ts'

/** File chooser options for a kit drop zone. */
export type UploadZone = {
  /** MIME types or extensions accepted by the file picker. The app's blob
   * settings control which uploads the server takes. */
  accept?: string
  label?: string
  /** Use the image itself as the picker for a single replaceable image. */
  image?: { src?: string; limit: number }
}

let display = (row: UploadBundle, online: boolean): string => {
  if (row.upload_result) return 'Uploaded'
  if (row.upload_failed) return 'Not uploaded'
  if (!online) return 'Waiting for a connection'
  if (row.upload_waiting) return 'Trying again soon'
  if (row.upload_sending) return 'Uploading'
  return 'Waiting its turn'
}

let item = (
  row: UploadBundle,
  online: boolean,
  retry: (eid: string) => void,
  cancel: (eid: string) => void,
) => {
  let { upload, upload_failed: failure } = row
  return h(
    Drop.Item,
    { key: row.entity.eid, mod: failure && 'failed' },
    h(Drop.Name, { title: upload.path }, upload.path),
    h(Drop.Size, {}, display(row, online)),
    !row.upload_result && !failure && h(Drop.Progress, {
      'aria-label': `Upload progress for ${upload.path}`,
      value: uploadedBytes(row),
      max: upload.bytes || 1,
    }),
    failure && !failure.missing && h(Button, {
      type: 'button',
      'aria-label': `Retry ${upload.path}`,
      onClick: () => retry(row.entity.eid),
    }, 'Retry'),
    !row.upload_result && h(Button, {
      type: 'button',
      'aria-label': `${failure?.missing ? 'Remove' : 'Cancel'} ${upload.path}`,
      onClick: () => cancel(row.entity.eid),
    }, failure?.missing ? 'Remove' : 'Cancel'),
    failure && h(Drop.Note, {}, failure.reason),
    row.upload_waiting?.reason &&
      h(Drop.Note, {}, row.upload_waiting.reason),
  )
}

// What is still going is kept on the device the person chose it on.
let stillGoing = (n: number) =>
  n == 1
    ? '1 still going, kept on this device until it’s in. If you close this page, it continues when you open it again.'
    : `${n} still going, kept on this device until they’re in. If you close this page, they continue when you open it again.`

let progress = (rows: UploadBundle[]): JSX.Element | null => {
  if (!rows.length) return null
  let done = rows.filter((row) => row.upload_result).length
  let going = rows.filter((row) => !row.upload_result && !row.upload_failed)
    .length
  let max = rows.reduce((sum, row) => sum + row.upload.bytes, 0)
  return h(
    'div',
    {},
    h(
      Drop.Said,
      { role: 'status' },
      `${done} of ${rows.length} uploaded.`,
      going ? ` ${stillGoing(going)}` : '',
    ),
    h(Drop.Progress, {
      'aria-label': 'Total upload progress',
      max: max || rows.length,
      value: max
        ? rows.reduce((sum, row) => sum + uploadedBytes(row), 0)
        : done,
    }),
  )
}

let isFiles = (event: DragEvent) =>
  Array.from(event.dataTransfer?.types ?? []).includes('Files')

/** Mount a drop zone, file and folder pickers, and the queue's live progress.
 * Unmounting the zone leaves the page's queue running. */
export let bindUploads = (
  root: HTMLElement,
  queue: UploadQueue,
  { accept, label = 'File uploads', image }: UploadZone = {},
): () => void => {
  let watch = queue.watch()
  let face = surface(root)
  let closed = false
  let ready = false
  let saving = false
  let over = false
  let problem = ''
  let pending: UploadInput[] = []
  let preview: string | undefined

  let clearPreview = () => {
    if (preview) URL.revokeObjectURL(preview)
    preview = undefined
  }

  let failed = (error: unknown) => {
    problem = error instanceof Error ? error.message : String(error)
    draw()
  }
  let save = async (files: Promise<UploadInput[]> | UploadInput[]) => {
    if (!ready || saving) return
    saving = true
    problem = ''
    draw()
    try {
      let chosen = await files
      if (image) {
        let [first] = chosen
        if (!first) return
        let file = 'file' in first ? first.file : first
        if (file.size > image.limit) {
          throw new Error(`Choose an image under ${image.limit / 1024} KB.`)
        }
        await Promise.all(
          watch.value.filter((row) => row.upload_failed).map((row) =>
            queue.cancel(row.entity.eid)
          ),
        )
        clearPreview()
        preview = URL.createObjectURL(file)
        chosen = [first]
      }
      pending = chosen
      if (image) draw()
      await queue.add(pending)
      pending = []
    } catch (error) {
      failed(error)
    } finally {
      saving = false
      draw()
    }
  }
  let picked = (event: Event) => {
    let input = event.currentTarget as HTMLInputElement
    let files = Array.from(input.files ?? [])
    input.value = ''
    if (files.length && !pending.length) void save(files)
  }
  let open = () => {
    problem = ''
    void queue.ready.then(() => {
      ready = true
      draw()
    }, failed)
  }

  let draw = () => {
    if (closed) return
    let rows = watch.value
    let latest = image
      ? rows.reduce<UploadBundle | undefined>(
        (last, row) => !last || last.upload.at <= row.upload.at ? row : last,
        undefined,
      )
      : undefined
    let inFlight = latest && !latest.upload_result && !latest.upload_failed
    let disabled = !ready || saving || !!pending.length || !!inFlight
    face.draw(h(
      Drop,
      { 'aria-label': label },
      h(
        Drop.Zone,
        {
          mod: [over && 'over', image && 'icon'],
          onDragOver: (event: DragEvent) => {
            if (!isFiles(event)) return
            event.preventDefault()
            if (disabled || over) return
            over = true
            draw()
          },
          onDragLeave: (event: DragEvent) => {
            if (
              !over ||
              (event.currentTarget as HTMLElement).contains(
                event.relatedTarget as Node | null,
              )
            ) return
            over = false
            draw()
          },
          onDrop: (event: DragEvent) => {
            if (!event.dataTransfer || !isFiles(event)) return
            event.preventDefault()
            over = false
            draw()
            if (!disabled) void save(dropped(event.dataTransfer))
          },
          onPaste: (event: ClipboardEvent) => {
            let files = Array.from(event.clipboardData?.files ?? [])
            if (!image || !files.length) return
            event.preventDefault()
            if (!disabled) void save(files)
          },
        },
        h(Drop.File, {
          type: 'file',
          multiple: !image,
          accept,
          disabled,
          'aria-label': image ? label : undefined,
          onChange: picked,
        }),
        image
          ? h(Logo.Mark, {
            src: latest?.upload_result?.url || preview || image.src,
            className: 'Drop_Icon',
          })
          : h(
            Drop.Say,
            {},
            h(Drop.Choose, {}, 'Choose files'),
            ' or drop files or folders here',
          ),
      ),
      !image && h(
        'div',
        {},
        h(
          Drop.Zone,
          { mod: 'folder' },
          h(Drop.File, {
            type: 'file',
            multiple: true,
            webkitdirectory: '',
            accept,
            disabled,
            onChange: picked,
          }),
          h(Drop.Choose, {}, 'Choose folder'),
        ),
      ),
      !image && (problem || saving || !ready || !queue.online) &&
        h(
          Drop.Said,
          { role: 'status' },
          problem ||
            (saving
              ? 'Saving files…'
              : !queue.online
              ? 'Offline. Uploads resume when you reconnect.'
              : 'Opening uploads…'),
        ),
      problem && (pending.length || !ready)
        ? h(Button, {
          type: 'button',
          disabled: saving,
          onClick: () => ready ? void save(pending) : open(),
        }, 'Retry')
        : null,
      image &&
        h(
          Drop.Said,
          { role: 'status' },
          problem || latest?.upload_failed?.reason ||
            (saving || inFlight
              ? queue.online ? 'Saving…' : 'Will save when you reconnect'
              : latest?.upload_result
              ? 'Saved'
              : ''),
        ),
      image && !problem && latest?.upload_failed &&
        !latest.upload_failed.missing && h(Button, {
          type: 'button',
          onClick: () => void queue.retry(latest.entity.eid).catch(failed),
        }, 'Retry'),
      !image && progress(rows),
      !image && h(
        Drop.Chosen,
        { 'aria-label': 'Files' },
        rows.map((row) =>
          item(
            row,
            queue.online,
            (eid) => void queue.retry(eid).catch(failed),
            (eid) => void queue.cancel(eid).catch(failed),
          )
        ),
      ),
    ))
  }

  let off = watch.subscribe(draw)
  draw()
  open()
  return () => {
    clearPreview()
    closed = true
    off()
    watch.close()
    face.close()
  }
}
