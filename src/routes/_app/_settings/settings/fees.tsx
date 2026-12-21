import { createFileRoute } from '@tanstack/react-router'
import { Page } from '@/components/app/page-header'
import { FeeTablesPage } from '@/features/profit/fee-tables-page'

// Settings → Fee tables (V2 Week 4, read-only), behind GET /tenants/me capabilities.profit_enabled.
export const Route = createFileRoute('/_app/_settings/settings/fees')({
  staticData: { title: 'Settings' },
  component: () => (
    <Page className="mx-0 max-w-[1100px]">
      <FeeTablesPage />
    </Page>
  ),
})
