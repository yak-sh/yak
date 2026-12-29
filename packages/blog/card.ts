// A screenshot-ready link card; the host supplies the PNG renderer.
import { esc } from '@yaks/html/escape'
import { type Blog, web } from './paths.ts'
import type { Post } from './posts.ts'

export let card = (blog: Blog, post: Post): string => {
  let mark = web(blog, blog.mark)
  let size = post.title.length > 100 ? 49 : post.title.length > 68 ? 59 : 68
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${
    esc(post.title)
  }</title><style>
  *{box-sizing:border-box}body{margin:0;background:#f6f1e7;color:#27392d;font-family:system-ui,sans-serif}
  main{width:1200px;height:630px;padding:65px 80px;display:grid;grid-template-rows:auto 1fr auto;align-items:center;gap:22px}
  p,h1{margin:0;overflow-wrap:anywhere}.kind{font-size:30px;color:#4f6859}.by{display:flex;align-items:center;gap:20px;font-size:34px;font-weight:700}
  h1{font-size:${size}px;line-height:1.1}img{object-fit:contain}
  </style></head><body><main><p class="kind">${esc(post.kind ?? '')}</p><h1>${
    esc(post.title)
  }</h1>
  <p class="by">${
    mark ? `<img src="${esc(mark)}" width="88" height="88" alt="">` : ''
  }${esc(blog.name)}</p></main></body></html>`
}
