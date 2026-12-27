// The names of the providers config.ts and load.ts give this Worker
// (@yaks/serving/provider-names).
import {
  type ProviderNames,
  providerNamesOf,
} from '@yaks/serving/provider-names'
import { serving } from './config.ts'
import { providerFacets } from './load.ts'

export let {
  setting,
  configured,
  plugged,
  names,
  advertised,
  providerRows,
  planting,
}: ProviderNames = providerNamesOf({ facets: providerFacets, serving })
