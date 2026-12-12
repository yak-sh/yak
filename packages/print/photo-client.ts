import { type UploadBundle, uploadedBytes, uploads } from '@yaks/client/uploads'
import { mint } from '@yaks/graph'
import { surface } from '@yaks/react/draw'
import { Attachments, Button, Check, Field, Form } from '@yaks/ui/parts'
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
  let agreed = false, ready = false, error = ''
  let life = new AbortController()
  let { signal } = life
  let pending: Promise<void> | undefined
  let state: ReturnType<typeof open> | undefined
  let open = (draft: string) => {
    let url = base + 'photos/' + draft + '/'
    let group: string
    let send = (path: string, init: RequestInit) => {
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
  let start = (draft: string) => {
    let { queue } = state ??= open(draft)
    void queue.ready.then(() => {
      ready = true
      draw()
    }, failed)
  }
  let choose = async (files: File[]) => {
    if (!files.length) return
    let { queue, watch, draft } = state ??= open(mint())
    await queue.ready
    ready = true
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
  let add = (files: File[]) => {
    error = ''
    let work = (pending ?? Promise.resolve()).then(() => choose(files)).catch(
      failed,
    )
    pending = work
    void work.then(() => {
      if (pending === work) pending = undefined
      draw()
    })
    draw()
  }

  let remove = async (row: UploadBundle) => {
    if (!state) return
    let { queue, watch, send } = state
    let blob = row.upload_result?.blob
    if (
      blob &&
      !watch.value.some((other) =>
        other !== row && other.upload_result?.blob == blob
      )
    ) {
      await send('blob/' + blob, { method: 'DELETE' })
    }
    await queue.cancel(row.entity.eid)
    forget(row.entity.eid)
    error = ''
    draw()
  }
  let draw = () => {
    if (signal.aborted) return
    let rows = state?.watch.value ?? []
    face.draw(
      h(
        Form.Field,
        { 'data-replay-block': '' },
        h(
          Form.Label,
          {},
          'Photos to draw from ',
          h(Form.Optional, {}, '(optional)'),
        ),
        h(
          Form.Hint,
          {},
          'Add a person, pet, place or favorite thing. We use photos only to make this book, then delete them.',
        ),
        h(
          Check,
          {},
          h(Check.Input, {
            type: 'checkbox',
            checked: agreed,
            onInput: (event: Event) => {
              agreed = (event.currentTarget as HTMLInputElement).checked
              error = ''
              if (agreed && !ready) start(state?.draft ?? mint())
              if (agreed && state) {
                for (let row of rows) {
                  if (!row.upload_result && !row.upload_failed) {
                    void state.queue.retry(row.entity.eid).catch(failed)
                  }
                }
              }
              draw()
            },
          }),
          permission,
        ),
        agreed && rows.length < count &&
          h(Field, {
            type: 'file',
            accept: 'image/jpeg,image/png',
            multiple: true,
            'aria-label': 'Choose reference photos',
            hint,
            disabled: !ready || !!pending,
            onChange: (event: Event) => {
              let input = event.currentTarget as HTMLInputElement
              let files = Array.from(input.files ?? [])
              input.value = ''
              add(files)
            },
          }),
        ...rows.map((row) =>
          h(
            Form.Line,
            { key: row.entity.eid },
            previews.has(row.entity.eid) &&
              h(
                Attachments.Picture,
                {},
                h(Attachments.Image, {
                  src: previews.get(row.entity.eid),
                  alt: row.upload.name,
                }),
              ),
            h(
              'span',
              { 'role': 'status' },
              row.upload.name + ' · ' + (!agreed && !row.upload_result
                ? 'Waiting for permission'
                : status(row)),
            ),
            row.upload_failed &&
              h(Button, {
                type: 'button',
                onClick: () => state?.queue.retry(row.entity.eid).catch(failed),
              }, 'Retry'),
            h(Button, {
              type: 'button',
              onClick: () => remove(row).catch(failed),
            }, 'Remove'),
          )
        ),
        error && h('span', { role: 'alert' }, error),
      ),
    )
  }

  try {
    let saved = browser.localStorage.getItem(name)
    if (saved) start(saved)
  } catch {
    error = 'Allow browser storage to add photos.'
  }
  draw()
  return {
    add,
    value: async () => {
      await pending
      if (error && agreed) throw new Error(error)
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
        ready = false
      }
      previews.forEach((_, id) => forget(id))
      agreed = false
      error = ''
      draw()
    },
    close: () => {
      life.abort(
        new Error('The book was closed. Reopen it to continue the upload.'),
      )
      previews.forEach((_, id) => forget(id))
      state?.queue.close()
      face.close()
    },
  }
}
