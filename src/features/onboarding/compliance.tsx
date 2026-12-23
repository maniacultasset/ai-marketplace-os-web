/**
 * Compliance facts: where each one is kept. Shared by setup step 2 (/setup/manufacturer) and
 * Settings > Compliance (/settings/compliance).
 *
 * The brand manufacturer is set once for the brand (GET/PATCH /brand-profile, ManufacturerCard);
 * Settings > Compliance also sets the marketer, packer and importer the same way (BrandParties).
 * Everything else a product label needs (country of origin, HSN, MRP, size, care) is a product fact,
 * given in the guided form or the spreadsheet. There are no other brand-wide compliance defaults,
 * so none are shown.
 */
import type { ReactNode } from 'react'
import { CardHead, LaCard } from '@/components/la/cards'
import { IconTile } from '@/components/la/icons'
import { ManufacturerCard } from '@/features/brand/manufacturer-card'
import { BrandPartyCard } from '@/features/brand/party-card'
import { OP_ACTION, useCan } from '@/lib/permissions'

/** The brand manufacturer card, editable with settings:manage (PATCH /brand-profile). */
export function BrandManufacturer({ onEditingChange }: { onEditingChange?: (editing: boolean) => void }) {
  const can = useCan()
  return <ManufacturerCard canEdit={can(OP_ACTION['PATCH /brand-profile'])} onEditingChange={onEditingChange} />
}

/** Settings > Compliance: every brand party (`default_<role>`), the manufacturer first. */
export function BrandParties() {
  const can = useCan()
  const canEdit = can(OP_ACTION['PATCH /brand-profile'])
  return (
    <div className="flex flex-col gap-4" data-testid="brand-parties">
      <ManufacturerCard canEdit={canEdit} />
      <BrandPartyCard role="marketer" canEdit={canEdit} />
      <BrandPartyCard role="packer" canEdit={canEdit} />
      <BrandPartyCard role="importer" canEdit={canEdit} />
    </div>
  )
}

/** Right column: where each declaration comes from, and the not-legal-advice note. */
export function ComplianceAside() {
  return (
    <>
      <LaCard pad="sm" data-testid="compliance-aside">
        <CardHead title="Where this appears" sub="Marketplaces show these facts on your listings." icon="info" />
        <ul className="mt-4 flex flex-col gap-2 text-small text-ink">
          <Declared where="Once for the brand">Manufacturer</Declared>
          <Declared where="On each product">Country of origin</Declared>
          <Declared where="On each product">Size, MRP and care</Declared>
        </ul>
        <p className="mt-3 text-caption text-ink-3">
          The manufacturer is set once here. The rest are set on each product, in the guided form or the spreadsheet.
        </p>
      </LaCard>
      <div className="flex items-start gap-3 rounded-card border border-line bg-canvas px-4 py-3">
        <IconTile icon="shield" size="sm" />
        <p className="text-small text-ink">We store what you tell us and never guess these facts. We don’t certify legal compliance, so check with your advisor.</p>
      </div>
    </>
  )
}

/** One fact and where it is set, as plain text: nothing here can be ticked, so nothing looks tickable. */
function Declared({ children, where }: { children: ReactNode; where: string }) {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-3">
      <span>{children}</span>
      <span className="text-caption text-ink-2">
        <span className="sr-only">: </span>
        {where}
      </span>
    </li>
  )
}
