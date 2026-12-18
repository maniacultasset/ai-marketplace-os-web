import { cn } from '@/lib/utils'
import { formatUsd } from './model'

/** A money figure as the server sent it (sub-cent kept), with tabular digits so columns line up. */
export function Usd({ value, className }: { value: string | null | undefined; className?: string }) {
  return <span className={cn('tabular-nums', className)}>{formatUsd(value)}</span>
}
