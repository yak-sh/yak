# @yaks/slack

Slack for [@yaks/chat](../chat/README.md): a chat
[platform](../chat/README.md#a-platform) that reads Slack's Events API callbacks
and posts threaded replies with a workspace's bot. In yaks.app a space owner
adds it from Connections, and a channel mention or direct message reaches the
space's Operator as a guest message, answered in the Slack thread.

A **workspace** is one Slack team. An **installation** is the app added to a
workspace, with that workspace's own bot token.

`slack` is the platform. `slack.hook.event` reads a callback's body as a heard
message, `slack.send` posts a reply, and `domain(token)` answers the workspace's
domain. The hook's scheme names the signature headers its host verifies.

```ts
import { domain, slack } from '@yaks/slack'
import { equal } from '@yaks/testing'

let heard = slack.hook!.event({
  type: 'event_callback',
  team_id: 'T1',
  authorizations: [{ is_bot: true, user_id: 'UBOT', team_id: 'T1' }],
  event: {
    type: 'app_mention',
    channel: 'C1',
    user: 'U2',
    ts: '1700000000.000100',
    text: '<@UBOT> what is due?',
  },
})
equal(heard, {
  account: 'T1',
  said: {
    id: 'C1:1700000000.000100',
    room: 'C1',
    server: 'T1',
    author: { id: 'U2', name: 'U2' },
    text: 'what is due?',
    at: '2023-11-14T22:13:20.000Z',
    addressed: 'mention',
    thread: 'C1:1700000000.000100',
  },
})

let body: unknown
let fetcher: typeof fetch = (_url, init) => {
  body = JSON.parse(String(init?.body))
  return Promise.resolve(
    Response.json({ ok: true, ts: '1700000001.000200' }),
  )
}
let reply = {
  room: 'C1',
  text: 'Friday',
  thread: 'C1:1700000000.000100',
}
equal(await slack.send('a-bot-token', reply, { fetch: fetcher }), {
  id: 'C1:1700000001.000200',
})
equal(body, {
  channel: 'C1',
  text: 'Friday',
  thread_ts: '1700000000.000100',
  unfurl_links: false,
  unfurl_media: false,
})

let tested: typeof fetch = () =>
  Promise.resolve(
    Response.json({ ok: true, url: 'https://acme.slack.com/' }),
  )
equal(await domain('a-bot-token', { fetch: tested }), 'acme.slack.com')
```

## Register the yaks.app Slack app

1. Sign in at [Your Apps](https://api.slack.com/apps) with the yaks.app Slack
   account. Create an app **From a manifest**, choosing a workspace yaks.app
   controls. Paste the JSON printed by the command below.
2. In **Basic Information**, save the **Client ID**, **Client Secret**, and
   **Signing Secret** in a 1Password item named `Slack yaks.app application`.
   Name the fields `client id`, `client secret`, and `signing secret`.
3. From a terminal with access to that vault, register the client with the
   command below. It copies the three fields directly to the platform vault. The
   signing secret verifies callbacks. OAuth provides each installation's bot
   token.
4. In **Event Subscriptions**, enable events and verify
   `https://yaks.app/slack/events`. Subscribe to the bot events `app_mention`
   and `message.im`, then save. Activate public distribution in **Manage
   Distribution** to allow installation in another workspace.

```sh
jq '{
  display_information: {name: "yaks.app"},
  features: {
    bot_user: {display_name: "yaks.app"},
    app_home: {messages_tab_enabled: true, messages_tab_read_only_enabled: false}
  },
  oauth_config: {
    redirect_urls: ["https://yaks.app/connections/callback"],
    scopes: {bot: .scopes}
  }
}' packages/connections/slack.json
```

```sh
yak admin client slack \
  "op://$VAULT/Slack yaks.app application/client id" \
  "op://$VAULT/Slack yaks.app application/client secret" \
  --signing "op://$VAULT/Slack yaks.app application/signing secret" \
  --as "$ADMIN"
```

## Test a workspace installation

1. As the owner of the yaks.app `checks` space, open its Connections page and
   connect Slack. On Slack's authorization screen choose a test workspace.
2. Invite the app to a test channel. Mention it in a message and verify its
   reply appears under that message. Mention it again within the thread and
   verify the next reply stays under the same root message.
3. Open the app's **Messages** tab, send a DM, and verify a threaded reply.
4. Disconnect Slack in Connections and send another mention. The workspace stops
   reaching the Operator. Use Slack's app settings to uninstall it from the
   workspace when desired.
