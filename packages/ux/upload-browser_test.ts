import type {
  UploadBundle,
  UploadInput,
  UploadQueue,
} from '@yaks/client/uploads'
import { mint } from '@yaks/graph'
import { equal, ok, test, until } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { bindUploads } from './upload-browser.ts'

test('the kit drop zone shows a storage refusal and can retry the same folder', async () => {
  let { document, Event } = parseHTML('<html><body><main></main></body></html>')
  let root = document.querySelector('main')!
  let file = new File(['photo'], 'lake.jpg', { type: 'image/jpeg' })
  let eid = mint()
  let rows: UploadBundle[] = []
  let checked = Promise.withResolvers<UploadInput[]>()
  let begun = Promise.withResolvers<UploadInput[]>()
  let attempts = 0
  let refusal = 'These files won’t fit in browser storage.'
  let update = () => {}
  let queue: UploadQueue = {
    ready: Promise.resolve(),
    online: true,
    file: () => Promise.resolve(undefined),
    watch: () => ({
      get value() {
        return rows
      },
      subscribe: (fn) => {
        update = () => fn(rows)
        return () => {}
      },
      close: () => {},
    }),
    add: (files) => {
      if (attempts++ == 0) {
        checked.resolve(Array.from(files))
        return Promise.reject(new Error(refusal))
      }
      begun.resolve(Array.from(files))
      return Promise.resolve([eid])
    },
    retry: () => Promise.resolve(),
    cancel: () => Promise.resolve(),
    close: () => {},
  }
  let off = bindUploads(root, queue, { accept: 'image/*' })
  try {
    await queue.ready
    ok(
      root.querySelector<HTMLInputElement>('input[type=file][accept="image/*"]')
        ?.multiple,
    )
    ok(root.querySelector('input[webkitdirectory]'))
    let next = [
      [{
        isFile: true,
        name: file.name,
        file: (ok: (file: File) => void) => ok(file),
      }],
      [],
    ]
    let dir = {
      isFile: false,
      name: 'Holiday',
      createReader: () => ({
        readEntries: (ok: (entries: unknown[]) => void) => ok(next.shift()!),
      }),
    }
    let event = new Event('drop', { bubbles: true, cancelable: true })
    Object.assign(event, {
      dataTransfer: {
        types: ['Files'],
        files: [],
        items: [{ kind: 'file', webkitGetAsEntry: () => dir }],
      },
    })
    root.querySelector('.Drop_Zone')!.dispatchEvent(event)
    equal(await checked.promise, [{ file, path: 'Holiday/lake.jpg' }])
    await Promise.resolve()
    equal(root.querySelector('[role=status]')?.textContent, refusal)
    equal(root.querySelector('.Drop_Item'), null)
    let retry = root.querySelector('button')!
    equal(retry.textContent, 'Retry')
    retry.dispatchEvent(new Event('click', { bubbles: true }))
    equal(await begun.promise, [{ file, path: 'Holiday/lake.jpg' }])
    await Promise.resolve()

    rows = [{
      entity: { eid },
      upload: {
        name: 'lake.jpg',
        path: 'Holiday/lake.jpg',
        bytes: file.size,
        mime: file.type,
        queue: 'photos',
        at: '2026-11-28T00:00:00.000Z',
        status: 'sending',
      },
      upload_sending: {},
      upload_parts: { size: 2, sent: [1] },
    }]
    update()
    equal(
      root.querySelector('.Drop_Item .Drop_Name')?.textContent,
      'Holiday/lake.jpg',
    )
    equal(root.querySelector('.Drop_Item progress')?.getAttribute('value'), '2')
    equal(
      root.querySelector('[role=status]')?.textContent,
      '0 of 1 uploaded. 1 still going, kept on this device until it’s in. If you close this page, it continues when you open it again.',
    )

    let reason =
      'Choose Holiday/lake.jpg again. The browser no longer has this file.'
    rows[0].upload_failed = { reason, missing: true }
    update()
    equal(root.querySelector('.Drop_Note')?.textContent, reason)
    equal(root.querySelector('.Drop_Item button')?.textContent, 'Remove')
    equal(root.querySelectorAll('.Drop_Item button').length, 1)
  } finally {
    off()
  }
})

let chooser = (add: UploadQueue['add']): UploadQueue => ({
  ready: Promise.resolve(),
  online: true,
  file: () => Promise.resolve(undefined),
  watch: () => ({ value: [], subscribe: () => () => {}, close: () => {} }),
  add,
  retry: () => Promise.resolve(),
  cancel: () => Promise.resolve(),
  close: () => {},
})

test('an icon can be pasted onto its preview and queues only one file', async () => {
  let { document, Event } = parseHTML('<html><body><main></main></body></html>')
  let root = document.querySelector('main')!
  let picked = Promise.withResolvers<UploadInput[]>()
  let rows: UploadBundle[] = []
  let eid = mint()
  let queue = chooser((files) => {
    picked.resolve(Array.from(files))
    rows.push({
      entity: { eid },
      upload: {
        name: 'first.png',
        path: 'first.png',
        mime: 'image/png',
        bytes: 3,
        queue: 'icon',
        at: '2026-11-28T00:00:00.000Z',
        status: 'waiting',
      },
      upload_waiting: { reason: 'The space is full.' },
    })
    return Promise.resolve([eid])
  })
  queue.watch = () => ({
    value: rows,
    subscribe: () => () => {},
    close: () => {},
  })
  queue.cancel = (id) => {
    equal(id, eid)
    rows.pop()
    return Promise.resolve()
  }
  let off = bindUploads(root, queue, {
    label: 'Icon',
    image: { src: 'https://example.com/icon.png', limit: 1024 },
  })
  try {
    await queue.ready
    let zone = root.querySelector('.Drop_Zone')!
    equal(
      zone.querySelector('img')?.getAttribute('src'),
      'https://example.com/icon.png',
    )
    equal(zone.querySelector('input')?.getAttribute('aria-label'), 'Icon')
    equal(zone.querySelector('input')?.hasAttribute('multiple'), false)
    let one = new File(['one'], 'first.png', { type: 'image/png' })
    let two = new File(['two'], 'second.png', { type: 'image/png' })
    let paste = new Event('paste', { bubbles: true, cancelable: true })
    Object.assign(paste, { clipboardData: { files: [one, two] } })
    zone.dispatchEvent(paste)
    equal(await picked.promise, [one])
    ok(
      root.querySelector('.Drop_Zone img')?.getAttribute('src')?.startsWith(
        'blob:',
      ),
    )
    await until(() => root.textContent?.includes('The space is full.'))
    ok(root.textContent?.includes('device'))
    let cancel = root.querySelector('button')!
    equal(cancel.textContent, 'Cancel')
    cancel.dispatchEvent(new Event('click', { bubbles: true }))
    await Promise.resolve()
    equal(
      root.querySelector('.Drop_Zone img')?.getAttribute('src'),
      'https://example.com/icon.png',
    )
  } finally {
    off()
  }
})

test('one unreadable file leaves its siblings queued and identifies only the files to choose again', async () => {
  let { document, Event } = parseHTML('<html><body><main></main></body></html>')
  let root = document.querySelector('main')!
  let file = new File(['photo'], 'lake.jpg')
  let saved: UploadInput[] = []
  let queue = chooser((files) => {
    saved = Array.from(files)
    return Promise.resolve([mint()])
  })
  let off = bindUploads(root, queue)
  try {
    await queue.ready
    let next = [
      [{
        isFile: true,
        name: 'lost.jpg',
        file: (_ok: unknown, no: (error: unknown) => void) =>
          no(new Error('No access')),
      }, {
        isFile: true,
        name: file.name,
        file: (ok: (file: File) => void) => ok(file),
      }],
      [],
    ]
    let event = new Event('drop', { bubbles: true, cancelable: true })
    Object.assign(event, {
      dataTransfer: {
        types: ['Files'],
        files: [],
        items: [{
          kind: 'file',
          webkitGetAsEntry: () => ({
            isFile: false,
            name: 'Holiday',
            createReader: () => ({
              readEntries: (ok: (entries: unknown[]) => void) =>
                ok(next.shift()!),
            }),
          }),
        }],
      },
    })
    root.querySelector('.Drop_Zone')!.dispatchEvent(event)
    await until(() => !root.textContent?.includes('Saving'))
    equal(saved, [{ file, path: 'Holiday/lake.jpg' }])
    ok(root.textContent?.includes('Holiday/lost.jpg'))
    ok(!root.querySelector('input')?.disabled)
  } finally {
    off()
  }
})
