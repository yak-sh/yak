## The app's own MCP server

Every app answers MCP at its own address, `<app>/mcp`:
`https://shop.example/mcp` on a domain attached to the app,
`https://<space>.yaks.app/<app>/mcp` otherwise. This is what a business gives
its customers to add to ChatGPT or Claude. Its tools are the app's commands the
caller may run, under the names in `vocab.json`, with no `commands`/`command`
indirection: a customer sees the `floor: "person"` ones, a member every command
the app lets them in to. A call runs the command as `./api/command` does and
answers its words as text and its value as structured content. A customer can
also reach the same commands from yaks.app's connector
([A customer's assistant](command-names-listing-and-calling.md#a-customers-assistant)).

A customer signs in through yaks.app's OAuth with the app's door as the
resource. The protected-resource metadata is at
`<app>/.well-known/oauth-protected-resource/mcp`, the consent page names the
app, and the token opens that one door and nothing else of the person's account.
