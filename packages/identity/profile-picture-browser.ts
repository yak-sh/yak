/** Crop the selected photo locally. Only the square crop, without source metadata, is sent. */
import { tell } from '@yaks/dashboard/page-feedback'
import { CROP, PICTURE } from '@yaks/platform/profile-picture'

const SOURCE_LIMIT = 25 * 1024 * 1024
let blobOf = (canvas: HTMLCanvasElement) =>
  new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))

/** Draw a square from the photo, using normalized zoom and position controls. */
export let crop = (
  w: number,
  h: number,
  zoom: number,
  x: number,
  y: number,
): [number, number, number, number] => {
  let side = Math.min(w, h) / (1 + 3 * zoom)
  return [(w - side) * x, (h - side) * y, side, side]
}

/** Bind the editor for this visit; return a cleanup for navigation. */
export let bindPicture = (root: HTMLElement): () => void => {
  let card = root.querySelector<HTMLElement>('[data-picture-card]')
  let editor = card?.querySelector<HTMLFormElement>('[data-picture-editor]')
  if (!card || !editor) return () => {}
  let canvas = editor.querySelector('canvas')!
  let remove = card.querySelector<HTMLButtonElement>('[data-picture-remove]')!
  let submit = editor.querySelector<HTMLButtonElement>('[type=submit]')!
  let controls = [...editor.querySelectorAll<HTMLInputElement>('input')]
  let life = new AbortController()
  let { signal } = life
  let image: ImageBitmap | undefined
  let generation = 0
  let waiting = false
  let paint = () => {
    if (!image) return
    let [z, x, y] = controls.map((c) => c.valueAsNumber / 100)
    let ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, CROP, CROP)
    ctx.drawImage(
      image,
      ...crop(image.width, image.height, z, x, y),
      0,
      0,
      CROP,
      CROP,
    )
  }
  let close = () => {
    generation++
    image?.close()
    image = undefined
    editor.hidden = true
  }
  let open = async (file: Blob) => {
    let turn = ++generation
    tell(card, '')
    try {
      if (file.size > SOURCE_LIMIT) throw new Error('too large')
      let photo = await createImageBitmap(file)
      if (turn != generation || signal.aborted) return photo.close()
      image?.close()
      image = photo
      editor.reset()
      editor.hidden = false
      paint()
      controls[0].focus()
    } catch {
      if (turn == generation && !signal.aborted) {
        tell(card, 'Choose a photo the browser can open, up to 25 MB.', true)
      }
    }
  }
  let write = async (saving: boolean) => {
    if (waiting || saving && !image) return
    waiting = submit.disabled = remove.disabled = true
    tell(card, saving ? 'Saving profile picture…' : 'Removing profile picture…')
    try {
      let body = saving ? await blobOf(canvas) : undefined
      if (saving && !body) throw new Error('no crop')
      let response = await fetch(`${PICTURE}?picture`, {
        method: saving ? 'PUT' : 'DELETE',
        body,
        signal,
      })
      if (response.status != 204) throw new Error('picture not changed')
      close()
      tell(card, saving ? 'Profile picture saved.' : 'Profile picture removed.')
    } catch {
      if (!signal.aborted) {
        tell(
          card,
          saving
            ? 'The profile picture couldn’t be saved. Try again.'
            : 'The profile picture couldn’t be removed. Try again.',
          true,
        )
      }
    } finally {
      waiting = submit.disabled = remove.disabled = false
    }
  }
  card.addEventListener('change', (event) => {
    let input = event.target as HTMLInputElement
    if (!input.matches('[data-picture-file]') || !input.files?.[0]) return
    let file = input.files[0]
    input.value = ''
    if (!waiting) void open(file)
  }, { signal })
  editor.addEventListener('input', paint, { signal })
  editor.addEventListener('submit', (event) => {
    event.preventDefault()
    void write(true)
  }, { signal })
  editor.querySelector('[data-picture-cancel]')?.addEventListener(
    'click',
    close,
    { signal },
  )
  remove.addEventListener('click', () => void write(false), { signal })
  let unbindCamera = camera(card, signal, (frame) => void open(frame))
  return () => {
    unbindCamera()
    life.abort()
    close()
  }
}

// Mobile uses native capture; desktop browsers can take a frame without a file picker.
let camera = (
  card: HTMLElement,
  signal: AbortSignal,
  took: (frame: Blob) => void,
) => {
  let box = card.querySelector<HTMLElement>('[data-picture-camera]')!
  let video = box.querySelector('video')!
  let start = card.querySelector<HTMLButtonElement>('[data-picture-webcam]')!
  let generation = 0
  let stop = () => {
    generation++
    for (let t of (video.srcObject as MediaStream | null)?.getTracks() ?? []) {
      t.stop()
    }
    video.srcObject = null
    box.hidden = true
  }
  let open = async () => {
    stop()
    let turn = generation
    tell(card, '')
    start.disabled = true
    try {
      let stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user' },
      })
      if (signal.aborted || generation != turn) {
        for (let t of stream.getTracks()) t.stop()
        return
      }
      video.srcObject = stream
      box.hidden = false
      box.querySelector<HTMLButtonElement>('button')?.focus()
    } catch {
      if (!signal.aborted) {
        tell(
          card,
          'The camera isn’t available. Allow camera access or upload a photo.',
          true,
        )
      }
    } finally {
      start.disabled = false
    }
  }
  let snap = () => {
    if (!video.videoWidth) return
    let canvas = card.ownerDocument.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext('2d')!.drawImage(video, 0, 0)
    stop()
    void blobOf(canvas).then((frame) => {
      if (frame && !signal.aborted) took(frame)
    })
  }
  start.addEventListener('click', () => void open(), { signal })
  box.querySelector('[data-picture-snap]')?.addEventListener('click', snap, {
    signal,
  })
  box.querySelector('[data-picture-camera-close]')?.addEventListener(
    'click',
    () => {
      stop()
      start.focus()
    },
    { signal },
  )
  card.addEventListener('change', (event) => {
    if ((event.target as Element).matches('[data-picture-file]')) stop()
  }, { signal })
  return stop
}
