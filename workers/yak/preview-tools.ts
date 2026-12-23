// The preview tool as it is bound to the Worker's host.
import { connectorTools } from './connector-tools.ts'

export let tools = connectorTools.filter(({ name }) => name == 'app_preview')
