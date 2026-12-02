/** The image variant of a video address, retaining any other route arguments. */
export let posterUrl = (
  src: string,
  width = 640,
  base = document.baseURI,
): string => {
  let url = new URL(src, base)
  url.searchParams.delete('download')
  url.searchParams.set('width', String(width))
  // Older poster responses were immutable even when their stored frame changed.
  url.searchParams.set('poster', '2')
  url.hash = ''
  return url.href
}

/** A film's still and play mark. With controls, the cover plays inline. */
export let videoCover = (
  src: string,
  title: string,
  { controls = false, width = 640 }: { controls?: boolean; width?: number } =
    {},
): HTMLSpanElement => {
  let wrap = document.createElement('span')
  wrap.className = 'VideoCover'
  wrap.style.cssText =
    'display:grid;position:relative;place-items:center;overflow:hidden;background:#242623'
  wrap.style.aspectRatio = controls ? '16 / 9' : '4 / 3'
  let media = controls
    ? document.createElement('video')
    : document.createElement('img')
  media.className = 'VideoCover_Media'
  media.style.cssText = 'position:absolute;inset:0;width:100%;height:100%'
  media.style.objectFit = controls ? 'contain' : 'cover'
  let poster = posterUrl(src, width)
  let play = controls
    ? document.createElement('button')
    : document.createElement('span')
  play.className = 'VideoCover_Play'
  play.style.cssText =
    'position:relative;display:grid;place-items:center;width:2.75rem;height:2.75rem;border:0;border-radius:50%;background:#161916dc;color:white;font:1rem system-ui'
  play.textContent = '▶'

  if (media instanceof HTMLVideoElement && play instanceof HTMLButtonElement) {
    media.controls = true
    media.playsInline = true
    media.preload = 'none'
    media.poster = poster
    media.src = src
    media.setAttribute('aria-label', title)
    play.type = 'button'
    play.style.cursor = 'pointer'
    play.setAttribute('aria-label', `Play ${title}`)
    play.addEventListener('click', () => {
      // The video's native controls also handle playback and show any errors.
      void media.play().catch(() => media.focus())
    })
    media.addEventListener('play', () => {
      play.style.display = 'none'
      if (document.activeElement == play) media.focus()
    })
    media.addEventListener('ended', () => play.style.display = 'grid')
  } else if (media instanceof HTMLImageElement) {
    media.alt = ''
    media.decoding = 'async'
    media.addEventListener('error', () => media.remove(), { once: true })
    media.src = poster
    play.setAttribute('aria-hidden', 'true')
  }

  wrap.append(media, play)
  return wrap
}
