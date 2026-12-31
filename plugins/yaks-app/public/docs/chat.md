---
doc:
  title: Embedded Operator Chat
guide:
  slug: chat
  asks:
    - say: 'Put a box in the staff portal where people can ask our workspace assistant about their work.'
      needs: ['api:./api/operator-chat.js']
  brief: visitor chat with a script tag, kit component, hook or streaming API
  description: >-
    Add the space's Operator or a named agent to a yaks app. Choose who
    may chat, let visitors create and share records, and use the same
    conversation from HTML, the UI kit, a custom interface or curl.
---

# Embedded Operator Chat

Chat starts off. A space owner asks for it, and their Operator or assistant
turns it on with `app_set(app, chat: 'signed-in')` for signed-in people or
`'anyone'` to include guests; `'off'` turns it off. Chat uses the space’s model
budget, so the Operator asks the owner to approve when someone else’s words led
to the request. People still need
[access to the app](./sharing.md#access-settings).

Try the conversation in the live app. Preview links cannot open a visitor’s
chat.

## One line of HTML

Put this where the conversation should appear in the app’s `index.html`.

```html
<script type="module" src="./api/operator-chat.js"></script>
```

The space’s Operator answers in a separate conversation for each visitor. Use
`data-agent="Tutor"` for a named agent with its own thread, and
`data-instructions` for public directions such as how to write a program for the
app. Visitors can change these inputs. Keep secrets out of them.

## Creating and sharing records

In an `open` app, the agent can add records of the app’s declared kinds. For
example, describe the program format in the vocabulary for
`program{title, source}`. Asking for a program lets the agent call
`add_program`. The store checks the visitor’s write permissions. A component
with `floor: "person"` requires sign-in. One with `floor: "editor"` is
unavailable in visitor chat.

A successful save includes an **Open result** link. Have the app read `?id=`
followed by the record’s eid, or set `data-share="#s={eid}"` for an app that
opens records by hash. The link shares only the record, subject to its read
permissions. Test it from a second browser.

Chat offers creation tools for new rows only. It skips identity-derived kinds
and honors `tools: false`. Visitors get no access to the Operator’s private
conversations, space management or app worker commands. Chat uses the space’s
[model budget and visitor limits](./models.md#who-may-call-a-model) even if the
app keeps direct model access closed. On the Free plan it answers on a
[model that plan pays for](./models.md#which-text-models-the-free-plan-pays-for),
such as `gpt-6-luna`. A turn with tools can use several model calls.

## Kit component

In a [kit app](./kits.md), declare `"@yaks/operator": "platform"` in
`package.json` dependencies. Import the component in the page module.

    import { OperatorChat } from '@yaks/operator/operator-chat'

Render `<OperatorChat />` in the app’s skin. The optional props are `agent`,
`instructions`, `share`, `placeholder` and `className`.

## Custom interface

With `"@yaks/ux": "platform"`, use the hook in your own component. Render
`chat?.lines`, call `send(text)` on submit and show `problem?.message` or
`chat?.error` on failure. A sign-in prompt uses `problem.signIn`. Disable Send
while `pending || chat?.busy` and clear the draft when `send` resolves to true.

    import { useConversation } from '@yaks/ux/conversation'

    const { chat, send, pending, problem, refresh } = useConversation({ agent: 'Tutor' })

For plain JavaScript, import `conversation` from the same module. It takes the
same options. Call `read()`, `send(text, thread)` and iterate `stream()` with
`for await` on the returned client.

## HTTP API

Set `app` to the app’s URL ending in `/`. Keep the visitor’s cookie between
requests. This example uses guest access.

```sh
url="${app}api/operator/chat"
curl -c cookies "$url"
curl -b cookies -c cookies -H 'Content-Type: application/json' \
  -d '{"say":"Make a program that blinks twice."}' "$url"
curl -b cookies -N -H 'Accept: text/event-stream' "$url"
```

`GET` returns `{thread, agent, lines, busy, error?}` for the current visitor.
The snapshot covers the latest 100 transcript entries. Each line has `id`,
`from` (`user` or `agent`), `text` and optionally `at` and `link`. `POST` takes
`say` and optional `agent`, `instructions`, `share` and `thread`. It returns 202
with the current snapshot. Pass the thread from the last read to detect a
changed visitor (409). For a named agent, use `?agent=Tutor` on both reads and
`"agent":"Tutor"` in the message.

The event stream sends updated snapshots as entries arrive and closes when
`busy` is false. Reconnect to pick up a reply after closing the page.

Back to the guide at <https://yaks.app/docs.md>.

## Operator conversation activity

The Operator conversation shows tool activity under the request that started it.
Tool steps show what is running, what finished, or why a step failed. Open a
folded activity list to see all its steps. When a step ran in a helper session,
its details link to that session. The **Working on** panel shows only the tool
steps currently running.
