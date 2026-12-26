import { createFileRoute } from '@tanstack/react-router'
import { Page, PageHeader } from '@/components/app/page-header'
import { BrandParties, ComplianceAside } from '@/features/onboarding/compliance'
import { SetupColumns } from '@/features/onboarding/setup-frame'

/** Settings > Legal details: the brand parties (manufacturer, marketer, packer, importer) and where the other facts live (owner: onboarding). */
export const Route = createFileRoute('/_app/_settings/settings/compliance')({
  staticData: { title: 'Settings' },
  component: () => (
    <Page className="mx-0 max-w-[1100px]">
      <PageHeader title="Legal details" description="Who makes, packs or imports your products." />
      {/* The settings sub-nav takes 200px, so the context column joins the card only from 1280px. */}
      <SetupColumns asideFrom="xl" className="lg:grid-cols-1 xl:grid-cols-[minmax(0,1fr)_300px]" main={<BrandParties />} aside={<ComplianceAside />} />
    </Page>
  ),
})
