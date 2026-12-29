/** The place of the comparison (`SentCard`) on the page of one live listing: `/listings/{id}/live#sent`. */
export const SENT_HASH = 'sent'

export function goToSent() {
  const card = document.getElementById(SENT_HASH)
  card?.scrollIntoView?.({ block: 'start' })
  card?.focus({ preventScroll: true })
}
