import type { Binding } from '@yaks/cloudflare-mail/binding'
import type { Graph } from '@yaks/graph'
import { html, text } from '@yaks/mail'
import { caught } from '@yaks/workerd/defects'
import {
  claimGuideEmail,
  pendingGuideEmails,
  releaseGuideEmail,
  type Subscriber,
} from './list.ts'

let hello = 'hello@printbound.net'
let site = 'https://printbound.net'
let guide = {
  subject: 'Your guide: how to make a picture book in ChatGPT',
  body: `You're on the list. We'll email you the moment ordering opens.

Until then, here's the guide. It has the starter prompt to paste into ChatGPT, and it shows how to keep your character looking like the same character on every page.

[Read the guide](${site}/make-a-picture-book-in-chatgpt)

When ordering opens, we print what you made as a 9×7 landscape picture book, full color throughout, from $34.99 softcover, $49.99 hardcover, all in with US shipping.

Those prices hold up to 48 pages — the classic picture-book length is 32 — and past that a book adds $0.30 a page. You see the final number before you pay.

— PrintBound`,
}

let headers = (url: string) => ({
  'List-Unsubscribe': `<${url}>`,
  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
})

// Both the guide and the launch announcement go to one subscriber at a time.
export let letter = (
  to: Subscriber,
  { subject, body }: typeof guide,
  from = hello,
) => {
  let token = encodeURIComponent(to.unsubscribe_token)
  let url = `${site}/unsubscribe?token=${token}`
  let footer =
    `You're getting this because you joined the launch list at printbound.net.
[Unsubscribe](${url})

Yak Shaving LLC (DBA PrintBound)
Yak Shaving LLC, 971 S Centerville Rd #2009, Sturgis, MI 49091`
  return {
    from,
    to: to.email,
    replyTo: hello,
    headers: headers(url),
    subject,
    text: text(body + '\n\n' + footer),
    html:
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;background:#f6f0e4;color:#1c2033;font-family:Georgia,'Times New Roman',serif;font-size:16px;line-height:1.65">
<div style="max-width:34rem;margin:0 auto;padding:32px 24px">
<div style="font-weight:700;font-size:20px;margin-bottom:20px">Print<span style="color:#8a5a16">Bound</span></div>
${html(body)}
<hr style="border:none;border-top:1px solid #ded3bd;margin:28px 0 12px">
<div style="font-size:13px;color:#54586b;line-height:1.5">${html(footer)}</div>
</div></body></html>`,
  }
}

export type Mail = {
  EMAIL?: Binding
  EMAIL_FROM?: string
  GUIDE_EMAIL_ENABLED?: string
}

export let sweepGuideEmails = async (g: Graph, env: Mail, now = Date.now()) => {
  let enabled = /^(on|1|true|yes)$/i.test(env.GUIDE_EMAIL_ENABLED?.trim() ?? '')
  let owed = await pendingGuideEmails(g, 25, now)
  if (!enabled || !env.EMAIL) {
    if (owed.length) console.warn(`Guide email is off, ${owed.length} waiting`)
    return 0
  }
  let sent = 0
  for (let to of owed) {
    let { email, unsubscribe_token } = to
    if (!await claimGuideEmail(g, email, now, unsubscribe_token)) continue
    try {
      await env.EMAIL.send(letter(to, guide, env.EMAIL_FROM || hello))
      sent++
    } catch {
      caught(new Error('Guide delivery failed'), { service: 'printbound' })
      await releaseGuideEmail(g, email)
    }
  }
  return sent
}
