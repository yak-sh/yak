import { type UploadBundle, uploadedBytes, uploads } from '@yaks/client/uploads'
import { mint } from '@yaks/graph'
import { surface } from '@yaks/react/draw'
import { Button, Check, Drop, ErrorNotice, Field, Form } from '@yaks/ui/parts'
import { createElement as h } from 'react'
import { COUNT, PHOTO, type PhotoInput } from './photos.ts'

export type PhotoPicker = {
  add: (files: File[]) => void
  value: () => Promise<PhotoInput | undefined>
  reset: () => Promise<void>
  close: () => void
}
export type { PhotoInput }

let permission =
  'I’m an adult and have the right to use these photos. I have express permission to draw each person pictured, including permission from a parent or guardian for each child.'
let status = (row: UploadBundle) =>
  row.upload_result
    ? 'Uploaded'
    : row.upload_failed
    ? row.upload_failed.reason
    : row.upload_waiting
    ? 'Waiting to retry'
    : Math.floor(uploadedBytes(row) * 100 / row.upload.bytes) + '% uploaded'

type Browser = {
  fetch: (url: string, init: RequestInit) => Promise<Response>
  localStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  indexedDB: IDBFactory
}

let request = async (
  fetch: Browser['fetch'],
  url: string,
  init: RequestInit,
) => {
  let response = await fetch(url, init)
  if (response.ok) return response.json()
  let answer = await response.json().catch(() => null)
  let message = answer?.error?.message ?? answer?.message ??
    'Couldn’t upload the photo. Please try again.'
  throw Object.assign(new Error(message), { status: response.status })
}

/** The same private draft survives reloads until the form acknowledges its
 * order. The platform queue exchanges each local file for a receipt. */
export let photoPicker = (
  container: HTMLElement,
  base: string,
  key: string,
  browser: Browser = globalThis,
  count: number = COUNT,
): PhotoPicker => {
  let face = surface(container)
  let hint = `Up to ${count} JPEG or PNG ${count === 1 ? 'photo' : 'photos'}, ${
    PHOTO / 1e6
  } MB in total.`
  let previews = new Map<string, string>()
  let forget = (id: string) => {
    let url = previews.get(id)
    if (url) URL.revokeObjectURL(url)
    previews.delete(id)
  }
  let name = 'book-photos:' + base + ':' + key
  let agreed = false, error = ''
  let life = new AbortController()
  let { signal } = life
  let pending: Promise<void> | undefined
  let unsaved: File[] = []
  let state: ReturnType<typeof open> | undefined
  let open = (draft: string) => {
    let url = base + 'photos/' + draft + '/'
    let group: string
    let send = (path: string, init: RequestInit) => {
      if (!agreed && init.method != 'DELETE') throw new Error(permission)
      let headers = new Headers(init.headers)
      headers.set('x-photo-group', group)
      headers.set('x-photo-consent', 'yes')
      return request(browser.fetch, url + path, { ...init, headers })
    }
    let queue = uploads({
      keepReceipts: true,
      // A paste or drop can precede consent. Queue it on this device only.
      online: () => agreed && globalThis.navigator?.onLine !== false,
      indexedDB: browser.indexedDB,
      scope: async (signal) => {
        group = (await request(browser.fetch, url + 'scope', { signal })).group
        return 'book:' + group
      },
      ask: send,
      report: failed,
    })
    let watch = queue.watch()
    watch.subscribe(() => draw())
    return { draft, queue, watch, send }
  }
  let failed = (cause: unknown) => {
    error = cause instanceof Error
      ? cause.message
      : 'Please try the photo upload again.'
    draw()
  }
  let restore = async (draft: string) => {
    state = open(draft)
    let { queue, watch } = state
    await queue.ready
    for (let { entity: { eid }, upload_result } of watch.value) {
      if (upload_result) continue
      let file = await queue.file(eid)
      if (file && !signal.aborted) previews.set(eid, URL.createObjectURL(file))
    }
  }
  let choose = async (files: File[]) => {
    let { queue, watch, draft } = state ??= open(mint())
    try {
      await queue.ready
    } catch {
      // This browser cannot name its private queue until the app confirms
      // its scope. Keep the selection for retry if that first read failed.
      unsaved.push(...files)
      throw new Error(
        'Couldn’t open your photo draft. Keep this page open and retry to save your photos.',
      )
    }
    let bytes = watch.value.reduce((sum, row) => sum + row.upload.bytes, 0)
    if (
      files.length + watch.value.length > count ||
      bytes + files.reduce((sum, file) => sum + file.size, 0) > PHOTO ||
      files.some(
        (f) =>
          !f.size ||
          !['image/jpeg', 'image/png'].includes(f.type),
      )
    ) throw new Error(hint)
    browser.localStorage.setItem(name, draft)
    let ids = await queue.add(files)
    if (!signal.aborted) {
      ids.forEach((id, i) => previews.set(id, URL.createObjectURL(files[i])))
    }
  }
  let wait = (save: () => Promise<void>) => {
    let work = (pending ?? Promise.resolve()).then(() => {
      if (!signal.aborted) return save()
    }).catch(failed)
    pending = work
    void work.then(() => {
      if (pending === work) pending = undefined
      draw()
    })
    draw()
  }

  let add = (files: File[]) => {
    if (!files.length && !unsaved.length) return
    error = ''
    wait(() => {
      let batch = unsaved.concat(files)
      unsaved = []
      return choose(batch)
    })
  }
  let paste = (event: ClipboardEvent) => {
    let files = Array.from(event.clipboardData?.files ?? [])
    if (!files.length) return
    event.preventDefault()
    add(files)
  }
  let chooseFiles = (event: Event) => {
    let input = event.currentTarget as HTMLInputElement
    add(Array.from(input.files ?? []))
    input.value = ''
  }
  let consent = (event: Event) => {
    agreed = (event.currentTarget as HTMLInputElement).checked
    if (agreed && state) {
      for (let row of state.watch.value) {
        if (!row.upload_result && !row.upload_failed) {
          void state.queue.retry(row.entity.eid).catch(failed)
        }
      }
    }
    draw()
  }
  let remove = async (row: UploadBundle) => {
    if (!state) return
    let { queue, watch, send } = state
    let blob = row.upload_result?.blob
    if (
      blob &&
      !watch.value.some((other) =>
        other.entity.eid !== row.entity.eid && other.upload_result?.blob == blob
      )
    ) {
      await send('blob/' + blob, { method: 'DELETE' })
    }
    await queue.cancel(row.entity.eid)
    forget(row.entity.eid)
    if (!watch.value.length) agreed = false
    error = ''
    draw()
  }
  let item = (row: UploadBundle) => {
    let { entity: { eid }, upload: { name }, upload_failed: failure } = row
    return h(
      Drop.Item,
      { key: eid, mod: 'unread' },
      previews.has(eid) &&
        h(Drop.Picture, { src: previews.get(eid), alt: name }),
      h(Drop.Name, { title: name }, name),
      failure && !failure.missing && h(Button, {
        type: 'button',
        'aria-label': 'Retry ' + name,
        onClick: () => state?.queue.retry(eid).catch(failed),
      }, 'Retry'),
      h(Button, {
        type: 'button',
        'aria-label': 'Remove ' + name,
        onClick: () => remove(row).catch(failed),
      }, 'Remove'),
      h(
        Drop.Note,
        { role: 'status' },
        !agreed && !row.upload_result && !failure
          ? 'Saved on this device. Confirm permission to upload.'
          : status(row),
      ),
    )
  }
  let draw = () => {
    if (signal.aborted) return
    let rows = state?.watch.value ?? []
    face.draw(
      h(
        Form.Field,
        { 'data-replay-block': '', onPaste: paste },
        h(Form.Label, { as: 'span' }, 'Add photos of who’s in the book'),
        rows.length < count && h(Field, {
          type: 'file',
          accept: 'image/jpeg,image/png',
          multiple: count - rows.length > 1,
          'aria-label': 'Choose reference photos',
          hint,
          disabled: !!pending || !!unsaved.length,
          onChange: chooseFiles,
        }),
        rows.length > 0 &&
          h(
            Drop.Chosen,
            { 'aria-label': 'Photos for your book' },
            rows.map(item),
          ),
        h(
          Form.Hint,
          {},
          'We use photos only to make your book, then delete them.',
        ),
        rows.length > 0 && h(
          Check,
          {},
          h(Check.Input, {
            type: 'checkbox',
            checked: agreed,
            onInput: consent,
          }),
          permission,
        ),
        unsaved.length > 0 && h(Button, {
          type: 'button',
          disabled: !!pending,
          onClick: () => add([]),
        }, 'Retry'),
        error && h(ErrorNotice, {
          onDismiss: () => {
            unsaved = []
            error = ''
            draw()
          },
        }, error),
      ),
    )
  }

  try {
    let saved = browser.localStorage.getItem(name)
    if (saved) wait(() => restore(saved))
  } catch {
    error = 'Allow browser storage to add photos.'
  }
  draw()
  return {
    add,
    value: async () => {
      await pending
      if (error) throw new Error(error)
      signal.throwIfAborted()
      if (!state) return
      let { queue, watch, draft } = state
      await queue.ready
      signal.throwIfAborted()
      if (!watch.value.length) return
      if (!agreed) {
        throw new Error(
          'Confirm you have permission to use the photos, or remove them.',
        )
      }
      if (watch.value.some((row) => !row.upload_result && !row.upload_failed)) {
        await new Promise<void>((resolve, reject) => {
          let stop = () => reject(signal.reason)
          signal.addEventListener('abort', stop, { once: true })
          let off = watch.subscribe((rows) => {
            if (rows.every((row) => row.upload_result || row.upload_failed)) {
              off()
              signal.removeEventListener('abort', stop)
              resolve()
            }
          })
        })
      }
      if (!watch.value.length) return
      if (!agreed || watch.value.some((row) => !row.upload_result)) {
        throw new Error('Please check the photos before continuing.')
      }
      let photos = [
        ...new Set(watch.value.map((row) => row.upload_result!.attachment)),
      ]
      return { draft, photos, consent: true }
    },
    reset: async () => {
      if (state) {
        let { queue, watch, draft } = state
        if (browser.localStorage.getItem(name) == draft) {
          browser.localStorage.removeItem(name)
        }
        await Promise.all(
          watch.value.map((row) => queue.cancel(row.entity.eid)),
        )
        queue.close()
        state = undefined
      }
      unsaved = []
      previews.forEach((_, id) => forget(id))
      agreed = false
      error = ''
      draw()
    },
    close: () => {
      life.abort(
        new Error('The book was closed. Reopen it to continue the upload.'),
      )
      unsaved = []
      previews.forEach((_, id) => forget(id))
      state?.queue.close()
      face.close()
    },
  }
}
