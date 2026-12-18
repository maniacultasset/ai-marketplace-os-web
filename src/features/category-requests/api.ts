/** W3C-43: the category request call and its capability (see ./model.ts for the contract). */
import { useMutation } from '@tanstack/react-query'
import { api, unwrap } from '@/api/client'
import { idempotencyHeader } from '@/api/idempotency'
import { useBrandProfile } from '@/features/brand/api'
import type { CategoryRequestOut } from './model'

/** Category requests are on for this brand (GET /tenants/me). False until the read lands. */
export function useCategoryRequestsEnabled(): boolean {
  return useBrandProfile().data?.data.capabilities?.category_requests_enabled === true
}

export interface SendVars {
  key: string
  words: string
  productId: string | null
}

export function useSendCategoryRequest() {
  return useMutation({
    mutationFn: ({ key, words, productId }: SendVars): Promise<CategoryRequestOut> =>
      unwrap(api.POST('/catalog/category-requests', { params: { header: idempotencyHeader(key) }, body: { words, product_id: productId } })),
  })
}
