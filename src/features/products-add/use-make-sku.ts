/**
 * Kuinn makes a SKU: POST /skus/suggestion (./sku-check.ts). One request at a time, so a second press
 * while it runs gets the same SKU. Each made SKU takes a number for good, so none is made in vain.
 */
import { useRef, useState } from 'react'
import { api, unwrap } from '@/api/client'
import { describeError, isApiError } from '@/api/errors'
import { idempotencyHeader, useIntentKey } from '@/api/idempotency'
import { OP_ACTION, useCan } from '@/lib/permissions'

const SLUG = /^[a-z0-9_]{2,64}$/

export function useMakeSku({ category, brandName }: { /** The made SKU carries its short code. */ category?: string; brandName?: string }) {
  const canMake = useCan()(OP_ACTION['POST /skus/suggestion'])
  const intent = useIntentKey()
  const running = useRef<Promise<string | null> | null>(null)
  const [making, setMaking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const ask = async (): Promise<string | null> => {
    setError(null)
    setMaking(true)
    try {
      const cat = (category ?? '').trim()
      const brand = (brandName ?? '').trim()
      const out = await unwrap(
        api.POST('/skus/suggestion', {
          params: { header: idempotencyHeader(intent.get()) },
          body: { ...(SLUG.test(cat) ? { category: cat } : {}), ...(brand ? { brand_name: brand.slice(0, 200) } : {}) },
        }),
      )
      intent.reset()
      return out.sku
    } catch (err) {
      if (isApiError(err) && err.type === 'IDEMPOTENCY_KEY_REUSED') intent.reset()
      setError(describeError(err))
      return null
    } finally {
      running.current = null
      setMaking(false)
    }
  }
  return {
    canMake,
    making,
    error,
    /** The new SKU, or null when none could be made (`error` says why). */
    make: (): Promise<string | null> => (running.current ??= ask()),
  }
}

export type SkuMaker = ReturnType<typeof useMakeSku>
