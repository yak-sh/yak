let site = 'https://printbound.net'

let page = (title: string, message: string, status = 200) =>
  new Response(
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="robots" content="noindex"><title>${title} — PrintBound</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
    font: 1.075rem/1.65 Georgia, serif; color: #1c2033; background: #f6f0e4 }
  main { max-width: 30rem; padding: 2rem; text-align: center }
  a { color: #3a3f8f }
  .brand { color: #8a5a16; font-size: 1.42rem; text-decoration: none }
</style></head>
<body><main><a class="brand" href="${site}/">✦ PrintBound</a>
<h1>${title}</h1><p>${message}</p></main></body></html>`,
    {
      status,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    },
  )

export let joined = () =>
  page(
    "You're on the list.",
    `We'll email you the moment ordering opens, with a launch offer for the first people in line.
  We've also sent the <a href="${site}/make-a-picture-book-in-chatgpt">guide</a>
  to your inbox. It walks you through making the book in ChatGPT today, starter prompt included.`,
  )

export let left = () =>
  page(
    "You're off the list.",
    `We won't email you about the PrintBound launch. If you change your mind, you can join
  the list again at <a href="${site}/">printbound.net</a>.`,
  )

export let stillOn = () =>
  page(
    "We couldn't take you off the list.",
    `Something broke on our end, so nothing changed. You're still on the list.
  Email <a href="mailto:hello@printbound.net">hello@printbound.net</a> and we'll take you off by hand.`,
    500,
  )

let advice: Record<string, string> = {
  invalid_email: 'Please enter a valid email address.',
  rate_limited:
    'That was a few tries in a row. Give it a minute, then try again.',
}

export let problem = (error: string, status: number) =>
  page(
    "You're not on the list yet.",
    `${
      advice[error] ??
        "We couldn't add you to the list just now. Please try again in a moment."
    }
    <a href="${site}/#waitlist">Back to the signup form</a>.`,
    status,
  )
