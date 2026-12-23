/**
 * Compliance facts: where each one is kept. Shared by setup step 2 (/setup/manufacturer) and
 * Settings > Legal details (/settings/compliance).
 *
 * The brand manufacturer is set once for the brand (GET/PATCH /brand-profile, ManufacturerCard);
 * Settings > Legal details also sets the marketer, packer and importer the same way (BrandParties).
 * Everything else a product label needs (country of origin, HSN, MRP, size, care) is a product fact,
 * given in the guided form or the spreadsheet. There are no other brand-wide compliance defaults,
 * so none are shown.
 */
import { useState, type ReactNode } from 'react'
import { Fold } from '@/components/app/fold'
import { CardHead, LaCard } from '@/components/la/cards'
import { IconTile } from '@/components/la/icons'
import { ManufacturerCard } from '@/features/brand/manufacturer-card'
import { BrandPartyCard } from '@/features/brand/party-card'
import { useBrandManufacturer } from '@/features/products/api'
import { OP_ACTION, useCan } from '@/lib/permissions'

/** The brand manufacturer card, editable with settings:manage (PATCH /brand-profile). */
export function BrandManufacturer({ onEditingChange }: { onEditingChange?: (editing: boolean) => void }) {
  const can = useCan()
  return <ManufacturerCard canEdit={can(OP_ACTION['PATCH /brand-profile'])} onEditingChange={onEditingChange} />
}

const OTHER_PARTIES = ['marketer', 'packer', 'importer'] as const

/**
 * Settings > Legal details: every brand party (`default_<role>`). The manufacturer is always in view;
 * the others fold into one line that opens by itself once one of them is saved.
 */
export function BrandParties() {
  const can = useCan()
  const canEdit = can(OP_ACTION['PATCH /brand-profile'])
  const saved = useBrandManufacturer().data?.data
  const [editing, setEditing] = useState<readonly string[]>([])
  const track = (role: string) => (on: boolean) => setEditing((e) => (on ? [...e, role] : e.filter((r) => r !== role)))
  return (
    <div className="flex flex-col gap-4" data-testid="brand-parties">
      <ManufacturerCard canEdit={canEdit} />
      <Fold
        title="Other companies on the label"
        text="(if different, or for imported goods)"
        open={OTHER_PARTIES.some((role) => !!saved?.[`default_${role}`])}
        keepOpen={editing.length > 0}
        testId="other-parties"
      >
        {OTHER_PARTIES.map((role) => (
          <BrandPartyCard key={role} role={role} canEdit={canEdit} onEditingChange={track(role)} />
        ))}
      </Fold>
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
        <p className="text-small text-ink">Kuinn stores what you enter and never guesses these facts. It doesn’t certify legal compliance, so check with your advisor.</p>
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
