import { type Drafts, useDraft } from '@yaks/ux'
import { Body, Button, Drop, Field, Form, Notice } from '@yaks/ui/parts'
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

export type RecordUpload = (file: File) => Promise<{ attachment: string }>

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
}

let valid = (file: File) =>
  file.type == 'application/pdf' || file.type.startsWith('image/') ||
  /\.(pdf|png|jpe?g|webp|gif|tiff?|heic|heif|bmp)$/i.test(file.name)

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
}: Props): JSX.Element => {
  let [busy, setBusy] = useState(false)
  let sending = useRef(false)
  let [over, setOver] = useState(false)
  let [message, report] = useState<string>()
  let [pending, keep] = useState<{ file: File; attachment?: string }>()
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
    if (sending.current) return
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
  let attach = (item: NonNullable<typeof pending>) =>
    void send(async () => {
      keep(item)
      let attachment = item.attachment ?? (await upload!(item.file)).attachment
      keep({ ...item, attachment })
      await save({ attachment, name: item.file.name })
      keep(undefined)
    })
  let receive = (files: FileList | null | undefined) => {
    if (!files?.length || sending.current || !upload) return
    let file = files[0]
    if (files.length != 1 || !valid(file)) {
      report('Choose one PDF or image.')
      return
    }
    attach({ file })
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
    upload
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
          accept: 'application/pdf,.pdf,image/*',
          disabled: busy,
          'aria-label': 'Choose a record PDF or image',
          onChange: (ev: Event) => {
            let input = ev.currentTarget as HTMLInputElement
            receive(input.files)
            input.value = ''
          },
        }),
        h(
          Drop.Say,
          {},
          busy && pending
            ? h(
              'span',
              { role: 'status' },
              pending.file.name,
              pending.attachment ? ' · Saving to lead…' : ' · Uploading…',
            )
            : compact
            ? 'Drop a PDF or image, or '
            : 'Drop a PDF or image here, or ',
          !busy && h(Drop.Choose, {}, 'choose a file'),
        ),
      )
      : null,
    message ? h(Notice, { mod: 'negative', role: 'alert' }, message) : null,
    !busy && pending
      ? h(Button, {
        type: 'button',
        onClick: () => attach(pending),
      }, 'Retry saving ' + pending.file.name)
      : null,
    h(
      Form,
      {
        onSubmit: (ev: Event) => {
          ev.preventDefault()
          void send(() => save({ note }))
        },
      },
      compact
        ? h('details', {}, h('summary', {}, 'Add search note'), noteField)
        : noteField,
      h(
        Button,
        { type: 'submit', disabled: busy || !!pending },
        busy && !pending ? 'Saving…' : 'Not found',
      ),
    ),
  )
}
