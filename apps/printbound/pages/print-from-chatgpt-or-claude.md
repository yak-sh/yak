---
title: Print what you make with ChatGPT or Claude
eyebrow: Setup guide
meta: Add PrintBound to ChatGPT or Claude once. Then say "print this", and you see the book, the price and a link to pay.
description: How to add PrintBound to ChatGPT or Claude, what to say to print a book you made in the chat, and what happens after you pay.
head: Print a Book From ChatGPT or Claude — PrintBound
---

<!-- deno-fmt-ignore-file -->

Make a book with ChatGPT or Claude: a picture book starring your child, a
grandparent's memoir, the family's recipes, the story of a trip. Then say "print
this". Once PrintBound is added to the chat, your assistant sends it the book,
and you see the pages and the price and get a link to pay. A person at
PrintBound looks over every order, then it's printed and mailed to you.

[Add it to ChatGPT](#chatgpt) · [Add it to Claude](#claude) ·
[What to say](#ask) · [What happens next](#next)

ChatGPT and Claude both let you add a service like PrintBound to the chat. Their
menus call it a "custom MCP server" or a "custom connector", and both ask for
its address. Copy it from here:

```prompt PrintBound's address
https://printbound.net/mcp
```

<h2 id="chatgpt">Add PrintBound to ChatGPT.</h2>

1. In ChatGPT, open **Plugins** and press **+**.
2. Choose **Add custom MCP server**.
3. Name it **PrintBound** and paste the address above.
4. Choose **OAuth** for authentication (it means you sign in to PrintBound with
   your email), accept the notice and press **Create**.
5. A PrintBound sign-in page opens. Enter your email, type the code we email
   you and press **Continue**.

Don't see **Add custom MCP server**? Some ChatGPT plans and work accounts don't
offer it yet. You can still order a finished book's PDF in our
[book studio](studio#new).

<h2 id="claude">Add PrintBound to Claude.</h2>

1. In Claude, open **Settings**, then **Connectors**.
2. Press **Add custom connector**.
3. Name it **PrintBound**, paste the address above and press **Add**. Leave the
   advanced settings empty.
4. Press **Connect**. A PrintBound sign-in page opens: enter your email, type
   the code we email you and press **Continue**.

On a Claude Team or Enterprise account, an owner adds the connector once under
**Organization settings → Connectors**, and then each person presses
**Connect**. A free Claude account can add one custom connector.

<h2 id="ask">What to say.</h2>

**Starting a picture book.** Connect PrintBound before writing or drawing so your
assistant can read the [picture book guide](make-a-picture-book-in-chatgpt).
If it can’t draw with the two reference pictures itself, it can write each
prompt for an image tool. Bring the finished pictures back to the chat.

```prompt Start a book
Help me make a book with PrintBound.
```

**A finished picture book.** Ask for the preview in the chat with your images.

```prompt Ask for the book
Print this picture book with PrintBound using the pages we made, in order, with our wraparound cover. Show me a preview, then a quote.
```

**A book of words.** A memoir, a collection of recipes or a story you wrote
together prints as a 6×9 paperback, from __PAPERBACK_PRICE__. Say:

```prompt Ask for the paperback
Put what we wrote together into a book and print it as a paperback with PrintBound. Show me a preview, then a quote.
```

**A finished PDF.** Upload it in our [book studio](studio#new) instead. You see
the pages and the price the same way.

<h2 id="next">What happens next.</h2>

1. **You see the pages.** The assistant shows you each page as it will print.
   Ask it to change anything first.
2. **You see the price.** Tell it how many copies you want, where to send
   them and how fast. Each extra copy costs much less: from
   __EXTRA_HARDCOVER_PRICE__ for a hardcover or __EXTRA_PAPERBACK_PRICE__ for a paperback. Copies in one
   order share shipping, so order them together. It shows the price of the
   books, the shipping and any tax, with the estimated delivery. It's an estimate: when the book arrives is up to the
   printer and the carrier, so we don't promise a date.
3. **You pay.** The assistant gives you a link to a secure checkout page.
4. **A person checks it, then it's printed.** We look over every order before
   it is printed, bound and mailed to you.

Ask the assistant about your order at any time. It tells you where the order
stands, and gives you the tracking number once it ships. To cancel, ask it to
cancel the order; a book that's already being printed may be too late to stop.
The [refund policy](refund) says when a canceled order is refunded.
