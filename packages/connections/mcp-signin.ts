import { parseUrl } from '@yaks/fp'

// Legacy MCP hosts that refuse this platform's OAuth clients, and the
// built integrations that can connect to the same service.
let alternatives = new Map([
  ['mcp.canva.com', { name: 'canva', title: 'Canva' }],
])

export let mcpAlternative = (url?: string) =>
  url && parseUrl(url)
    ? alternatives.get(new URL(url).hostname.replace(/\.$/, ''))
    : undefined

export let useIntegration = ({ title }: { title: string }) =>
  `This MCP server cannot sign in through yaks.app. Open ${title} on Connections.`
