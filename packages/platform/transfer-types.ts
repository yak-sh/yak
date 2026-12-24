// An app transfer offer and its answer.
export type Offer = {
  app: string
  from: string
  to: string
  giver: string
  recipient: string
  editor: boolean
}

export type Answer = 'accept' | 'accept-with-editor' | 'decline'
