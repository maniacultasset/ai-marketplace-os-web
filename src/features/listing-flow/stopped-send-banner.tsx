import { Banner } from '@/components/la'
import type { StoppedSend } from '@/features/listings/stopped-send'

/** Why nothing went out and what to do, on the listing's own pages. */
export function StoppedSendBanner({ stopped, className }: { stopped: StoppedSend; className?: string }) {
  return (
    <Banner tone="danger" role="alert" className={className} title={`${stopped.title}.`} data-testid="stopped-send">
      <StoppedSendText stopped={stopped} />
    </Banner>
  )
}

export function StoppedSendText({ stopped }: { stopped: StoppedSend }) {
  return (
    <>
      <span className="block text-[15px] leading-[22px] break-words">{stopped.message}</span>
      {stopped.note ? <span className="mt-1 block text-[15px] leading-[22px]">{stopped.note}</span> : null}
    </>
  )
}
