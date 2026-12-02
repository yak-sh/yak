/** @jsxImportSource react */
// The shared visible face of an addressed subscription refusal. The server
// supplies the durable reason/reference; this component keeps retry on the same
// stable subscription identity so success replaces the failure normally.
import { useState } from 'react'
import { retrySubscription, type SubscriptionRead } from '../live.ts'
import { Button, el } from '@yaks/ui'

let Frame = el('p', 'SubscriptionFailure')

export let SubscriptionFailure = ({ read }: { read: SubscriptionRead }) => {
  let [retried, setRetried] = useState(false)
  if (read.state.status != 'failed') return null
  return (
    <Frame>
      Query could not be loaded: {read.state.reason} [{read.state.reference}]
      {' '}
      <Button
        type='button'
        onClick={() => {
          setRetried(true)
          if (!retrySubscription(read.sub)) setRetried(false)
        }}
      >
        {retried ? 'retry again' : 'retry'}
      </Button>
      {retried && ' Retry requested.'}
    </Frame>
  )
}
