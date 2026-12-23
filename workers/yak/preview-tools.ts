// The preview tool as it is bound to the Worker's host.
import { appTools } from './tools.ts'

export let tools = appTools.filter(({ name }) => name == 'app_preview')
