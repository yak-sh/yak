---
title: Order your book from ChatGPT or Claude
eyebrow: Setup guide
meta: Connect PrintBound once, then ask for your book in the chat: it shows you the pages, the price and Lulu's delivery estimate, and opens checkout.
description: How to connect PrintBound to ChatGPT or Claude, what to say to print the picture book you made in the chat, and what happens after you ask.
head: Order a Printed Book From ChatGPT or Claude — PrintBound
---

<!-- deno-fmt-ignore-file -->

Made a picture book in ChatGPT? You can order it as a hardcover without
leaving the chat. Add PrintBound to ChatGPT or Claude once, and ask for your
book: PrintBound lays out the pages, shows them to you, quotes the price with
Lulu's estimate of when it arrives, and gives you a link to pay. A person at PrintBound looks
over every order before it is printed.

[Connect it to ChatGPT](#chatgpt) · [Connect it to Claude](#claude) ·
[What to say](#ask) · [What happens next](#next)

ChatGPT and Claude let you add services like PrintBound to the chat; their
menus call one a "custom MCP server" or a "custom connector". Either way they
ask for its address. Copy it from here:

```prompt PrintBound's address
https://printbound.net/mcp
```

<h2 id="chatgpt">Connect PrintBound to ChatGPT.</h2>

1. In ChatGPT, open **Plugins** and press **+**.
2. Choose **Add custom MCP server**.
3. Name it **PrintBound** and paste the address above.
4. Choose **OAuth** for authentication (that means you sign in to PrintBound
   with your email), accept the notice and press **Create**.
5. A PrintBound sign-in page opens. Enter your email, type the code we email
   you and press **Continue**.

No **Add custom MCP server** choice? Some ChatGPT plans and work accounts don't
offer it yet. You can still upload your book's PDF in our
[book studio](studio#new), the page on this site where you order a book, and
order it there.

<h2 id="claude">Connect PrintBound to Claude.</h2>

1. In Claude, open **Settings**, then **Connectors**.
2. Press **Add custom connector**.
3. Name it **PrintBound**, paste the address above and press **Add**. Leave the
   advanced settings empty.
4. Press **Connect**. A PrintBound sign-in page opens: enter your email, type
   the code we email you and press **Continue**.

On a Claude Team or Enterprise account, an owner adds the connector once under
**Organization settings → Connectors**, and then each person presses
**Connect**. A free Claude account can add one custom connector.

<h2 id="ask">What to say once it's connected.</h2>

**A picture book you made in ChatGPT.** Make the pages first; our
[free guide](make-a-picture-book-in-chatgpt) shows how to make them big enough
to print, with the words painted into the art. Then, in the same chat:

```prompt Ask for the book
Print this as a picture book with PrintBound: use the pages we made, in order, with the cover we made as the front. Show me a preview, then a quote for one hardcover.
```

**A story told in words.** Claude doesn't draw pictures, but in Claude or
ChatGPT, PrintBound can lay out a story you wrote together as a 6×9 paperback.
Say "Print our story as a paperback with PrintBound."

**A finished PDF.** Upload it in our [book studio](studio#new) instead, and you
see the pages, the price and Lulu's delivery estimate the same way.

<h2 id="next">What happens next.</h2>

1. **You see the pages.** The assistant shows you how the pages will print.
   Ask it to change anything first.
2. **You get a quote.** Tell it where the book goes and how fast you want it.
   The quote shows the price of the book, the shipping and any tax, with
   Lulu's estimate of when it arrives. That's Lulu's estimate, not our
   promise: when it arrives is up to Lulu and the carrier.
3. **You pay on a checkout page.** The assistant gives you a link to a secure
   checkout page. Once you've paid, your receipt is at printbound.net.
4. **A person checks it, then it's printed.** We look over every order before
   it goes to the press, then it is printed, bound and mailed to you.

You can ask the assistant where your order is at any time: it answers with the
order's status, and the tracking number once it ships. To cancel, ask it to
cancel the order; a book already being printed may be too late to stop. The
[refund policy](refund) says when a cancelled order is refunded.
