import type {
  UploadBundle,
  UploadInput,
  UploadQueue,
} from '@yaks/client/uploads'
import { mint } from '@yaks/graph'
import { equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { bindUploads } from './upload-browser.ts'

test('the kit drop zone takes a folder and shows progress on its queued file', async () => {
  let { document, Event } = parseHTML('<html><body><main></main></body></html>')
  let root = document.querySelector('main')!
  let file = new File(['photo'], 'lake.jpg', { type: 'image/jpeg' })
  let eid = mint()
  let rows: UploadBundle[] = []
  let begun = Promise.withResolvers<UploadInput[]>()
  let update = () => {}
  let queue: UploadQueue = {
    ready: Promise.resolve(),
    online: true,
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
      begun.resolve(Array.from(files))
      return Promise.resolve([eid])
    },
    retry: () => Promise.resolve(),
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
    equal(root.querySelector('[role=status]')?.textContent, '0 of 1 uploaded')
  } finally {
    off()
  }
})
