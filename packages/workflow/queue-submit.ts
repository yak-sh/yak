import { type Drafts, useDraft } from '@yaks/ux'
import { Body, Button, Drop, Field, Form, More, Notice } from '@yaks/ui/parts'
import { createElement as h, type JSX, useRef, useState } from 'react'
import { type Apply, error } from './queue-form.ts'
import {
  detailsPatch,
  type LookupDetails,
  lookupSearch,
} from './queue-lookup.ts'
import {
  type LookupSubmission,
  submitLookup,
  type Task,
  type WorkSource,
} from './work.ts'

export type RecordUpload = (
  file: File,
  options?: { progress: (part: number, sent: number[]) => void },
) => Promise<{ attachment: string }>

type Pending = {
  file: File
  attachment?: string
  sent?: number
  failure?: string
}

type Props = {
  row: Task
  source: WorkSource
  details?: LookupDetails
  actor: string
  now: () => number
  at: string
  apply: Apply
  drafts: Drafts
  upload?: RecordUpload
  compact?: boolean
  allowed?: boolean
}

let valid = (file: File) =>
  file.type == 'application/pdf' || file.type.startsWith('image/') ||
  ((!file.type || file.type == 'application/octet-stream') &&
    /\.(pdf|png|jpe?g|webp|gif|tiff?|heic|heif|bmp)$/i.test(file.name))

let FileStatus = ({ item, busy }: { item: Pending; busy: boolean }) => {
  let { file, attachment, sent, failure } = item
  return h(
    Drop.Item,
    { mod: failure ? 'failed' : undefined },
    h(Drop.Name, { title: file.name }, file.name),
    h(
      Drop.Size,
      { role: 'status' },
      failure
        ? 'Upload failed.'
        : attachment
        ? 'Uploaded.'
        : sent != null && busy
        ? 'Uploading…'
        : 'Waiting.',
    ),
    failure ? h(Drop.Note, {}, failure) : null,
    sent != null && busy && !attachment && !failure
      ? h(Drop.Progress, {
        'aria-label': `Uploading ${file.name}`,
        max: file.size || 1,
        value: sent || undefined,
      })
      : null,
  )
}

export let LookupSubmit = ({
  row,
  source,
  details,
  actor,
  now,
  at,
  apply,
  drafts,
  upload,
  compact,
  allowed = true,
}: Props): JSX.Element => {
  let [busy, setBusy] = useState(false)
  let sending = useRef(false)
  let [over, setOver] = useState(false)
  let [message, report] = useState<string>()
  let [skipped, skip] = useState<string[]>([])
  let [pending, keep] = useState<Pending[]>([])
  let key = at + ':search-note'
  let note = useDraft(key, drafts)
  let save = async (result: LookupSubmission) => {
    let [patch, ...history] = submitLookup(
      row,
      actor,
      now(),
      lookupSearch(row, details, source),
      result,
    )
    let { $was } = detailsPatch({}, details, row)
    await apply([{ ...patch, $was: { ...patch.$was, ...$was } }, ...history])
    drafts.spend(key)
  }
  let send = async (act: () => Promise<void>) => {
    if (sending.current || !allowed) return
    sending.current = true
    setBusy(true)
    report(undefined)
    try {
      await act()
    } catch (err) {
      report(error(err))
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  let attach = (items: Pending[]) =>
    void send(async () => {
      let batch: Pending[] = items.map(({ file, attachment }) => ({
        file,
        attachment,
      }))
      keep(batch)
      for (let [index, item] of batch.entries()) {
        if (item.attachment) continue
        let update = (patch: Partial<Pending>) => {
          batch = batch.map((file, i) =>
            i === index ? { ...file, ...patch } : file
          )
          keep(batch)
        }
        update({ sent: 0 })
        try {
          let { attachment } = await upload!(item.file, {
            progress: (part, sent) =>
              update({
                sent: sent.reduce(
                  (bytes, n) =>
                    bytes + Math.min(part, item.file.size - (n - 1) * part),
                  0,
                ),
              }),
          })
          update({ attachment })
        } catch (failure) {
          update({ failure: error(failure) })
        }
      }
      let files = batch.flatMap(({ file, attachment }) =>
        attachment ? [{ attachment, name: file.name }] : []
      )
      if (files.length !== batch.length) return
      await save({ files })
      keep([])
    })
  let receive = (files: FileList | null | undefined) => {
    if (!files?.length || sending.current || !allowed || !upload) return
    let items = Array.from(files)
    skip(items.filter((file) => !valid(file)).map((file) => file.name))
    let accepted = items.filter(valid)
    if (accepted.length) attach(accepted.map((file) => ({ file })))
  }
  let noteField = h(
    Form.Label,
    {},
    'Search note (optional)',
    h(Field, {
      value: note,
      placeholder: '',
      maxLength: 240,
      disabled: busy,
      onInput: (ev: Event) =>
        drafts.type(key, (ev.currentTarget as HTMLInputElement).value),
    }),
  )
  return h(
    Body,
    {},
    upload && allowed
      ? h(
        Drop.Zone,
        {
          mod: over ? 'over' : undefined,
          onDragOver: (ev: DragEvent) => {
            if (!ev.dataTransfer?.types.includes('Files')) return
            ev.preventDefault()
            setOver(!sending.current)
          },
          onDragLeave: (ev: DragEvent) => {
            if (
              !(ev.currentTarget as HTMLElement).contains(
                ev.relatedTarget as Node | null,
              )
            ) setOver(false)
          },
          onDrop: (ev: DragEvent) => {
            if (!ev.dataTransfer?.files.length) return
            ev.preventDefault()
            setOver(false)
            receive(ev.dataTransfer.files)
          },
        },
        h(Drop.File, {
          type: 'file',
          multiple: true,
          accept: 'application/pdf,.pdf,image/*',
          disabled: busy,
          'aria-label': 'Choose record PDFs or images',
          onChange: (ev: Event) => {
            let input = ev.currentTarget as HTMLInputElement
            receive(input.files)
            input.value = ''
          },
        }),
        h(
          Drop.Say,
          {},
          busy
            ? pending.length && pending.every((item) => item.attachment)
              ? h('span', { role: 'status' }, 'Saving to lead…')
              : 'Uploading files…'
            : compact
            ? 'Drop PDFs or images, or '
            : 'Drop PDFs or images here, or ',
          !busy && h(Drop.Choose, {}, 'choose files'),
        ),
      )
      : null,
    pending.length
      ? h(
        Drop.Chosen,
        {},
        pending.map((item, i) => h(FileStatus, { key: i, item, busy })),
      )
      : null,
    skipped.length
      ? h(
        Drop.Said,
        { role: 'status' },
        `Skipped ${skipped.join(', ')}. Choose PDFs or images.`,
      )
      : null,
    message ? h(Notice, { mod: 'negative', role: 'alert' }, message) : null,
    allowed && !busy && pending.length
      ? h(
        Button,
        {
          type: 'button',
          onClick: () => attach(pending),
        },
        pending.every((item) => item.attachment)
          ? 'Retry saving'
          : 'Retry uploads',
      )
      : null,
    allowed
      ? h(
        Form,
        {
          onSubmit: (ev: Event) => {
            ev.preventDefault()
            void send(() => save({ note }))
          },
        },
        compact
          ? h(More, {}, h(More.Summary, {}, 'Add search note'), noteField)
          : noteField,
        h(
          Button,
          { type: 'submit', disabled: busy || !!pending.length },
          busy && !pending.length ? 'Saving…' : 'Not found',
        ),
      )
      : null,
  )
}
