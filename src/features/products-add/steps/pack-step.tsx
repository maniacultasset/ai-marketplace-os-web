/** "How is it packed?" The box, where it was made, and, behind one line each, the maker, the tax code and the product's own size. */
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { PartyFields } from '@/features/products/intake-fields'
import { partyPlace, type PartyOut } from '@/features/products/intake-model'
import { attrNeededBy, marketplaceNames } from '@/features/products/needs'
import { CountryField, HsnField, PackageFields } from '@/features/products/seller-field-inputs'
import { packageEmpty } from '@/features/products/seller-fields'
import { BrandManufacturerDialog } from '../brand-manufacturer-dialog'
import { errorsUnder, StepGroup, type StepForm } from './step-form'

export interface BrandMaker {
  state: 'pending' | 'ready' | 'error'
  party: PartyOut | null
  retry: () => void
  /** This role may set it for the brand. */
  canSet: boolean
}

export function PackStep({ f, maker }: { f: StepForm; maker: BrandMaker }) {
  const { values: v } = f
  const sizeBy = attrNeededBy('product_dimensions', f.requirements, f.listOn)
  const taxCode = (
    <HsnField id="g-hsn" label="Tax code (HSN)" value={v.hsn} suggested={v.hsnSuggested} onChange={(hsn) => f.set({ hsn, hsnSuggested: false })} onBlur={() => f.touch('hsn_code')} error={f.errors.hsn_code} source={null} quiet submitCount={f.submitCount} />
  )
  return (
    <div className="flex flex-col gap-4">
      <PackageFields
        id="g-package"
        words={{ size: 'Box size in cm', weight: 'Packed weight', sizeHint: '', weightHint: '' }}
        value={v.pkg}
        onChange={(pkg) => f.set({ pkg })}
        onBlur={f.touch}
        errors={f.errors}
        source={null}
        quiet
        category={v.category}
        submitCount={f.submitCount}
      />
      <CountryField
        id="g-country"
        label="Made in"
        hint=""
        value={v.country}
        onChange={(country) => {
          f.set({ country })
          f.touch('country_of_origin')
          if (country) f.picked()
        }}
        error={f.errors.country_of_origin}
        source={null}
        quiet
        submitCount={f.submitCount}
        allowClear
      />
      {f.facts.taxCode ? taxCode : null}
      <div>
        <MakerGroup f={f} maker={maker} />
        {f.facts.taxCode ? null : (
          <StepGroup f={f} id="tax-code" title="Tax code" text={v.hsn.trim() ? `${v.hsn.trim()}${v.hsnSuggested ? ', from the type' : ''}` : '(optional)'} open={v.hsn.trim() !== '' && !v.hsnSuggested} errorKeys={['hsn_code']}>
            {taxCode}
          </StepGroup>
        )}
        <StepGroup
          f={f}
          id="product-size"
          title="The product’s own size and weight"
          text={sizeBy.length ? `The size is needed for ${marketplaceNames(sizeBy)}.` : '(optional)'}
          open={!packageEmpty(v.item) || sizeBy.length > 0}
          errorKeys={['item']}
        >
          <PackageFields
            kind="item"
            id="g-item"
            words={{ size: 'Size without the box, in cm', weight: 'Weight without the box', sizeHint: '', weightHint: '' }}
            value={v.item}
            onChange={(item) => f.set({ item })}
            onBlur={f.touch}
            errors={f.errors}
            source={null}
            quiet
            submitCount={f.submitCount}
          />
        </StepGroup>
      </div>
    </div>
  )
}

/**
 * The maker comes from the brand. A brand without one, or one that did not load, never sends the person to
 * another page: it is set for the brand in a dialog over the form, or entered for this product only.
 */
function MakerGroup({ f, maker }: { f: StepForm; maker: BrandMaker }) {
  const { ownManufacturer: own, manufacturer } = f.values
  const { state, party } = maker
  const text = own ? 'Only for this product' : state === 'pending' ? 'Loading' : state === 'error' ? 'It could not be loaded.' : party ? `${party.legal_name}, from your brand` : 'Your brand has no maker yet.'
  const setOwn = (ownManufacturer: boolean) => f.set({ ownManufacturer })
  const none = state === 'ready' && !party
  const [settingBrand, setSettingBrand] = useState(false)
  const setForBrandRef = useRef<HTMLButtonElement>(null)
  const lineRef = useRef<HTMLButtonElement>(null)
  return (
    <>
      {/* Outside the line that opens it: its button goes away as soon as the brand has a maker. */}
      <BrandManufacturerDialog open={settingBrand} onClose={() => setSettingBrand(false)} onReturnFocus={() => (setForBrandRef.current ?? lineRef.current)?.focus({ preventScroll: true })} />
      <StepGroup f={f} lineRef={lineRef} id="maker" title="Maker" text={text} open={own || state === 'error' || none} errorKeys={['manufacturer']}>
        {own ? (
          <div className="flex flex-col gap-3">
            <PartyFields id="g-mfr" value={manufacturer} onChange={(p) => f.set({ manufacturer: p })} errors={errorsUnder(f.errors, 'manufacturer.')} onBlur={(k) => f.touch(`manufacturer.${k}`)} submitCount={f.submitCount} />
            <div>
              <Button type="button" variant="ghost" size="sm" className="-ml-3" onClick={() => setOwn(false)}>
                {party ? 'Use the brand’s maker' : 'Add it later'}
              </Button>
            </div>
          </div>
        ) : state === 'pending' ? (
          <Skeleton className="h-12 rounded-control" />
        ) : (
          <div className="flex flex-col items-start gap-3 text-small text-ink-2">
            {party ? (
              <p data-testid="brand-manufacturer">
                <b className="block text-ink">{party.legal_name}</b>
                {[party.address_line1, party.address_line2, partyPlace(party)].filter(Boolean).join(', ')}
              </p>
            ) : state === 'error' ? (
              <p role="alert">Couldn’t load your brand’s maker. Try again, or enter it here.</p>
            ) : (
              <p>{maker.canSet ? 'Set it once for every product, or enter it for this one. You can also add it later.' : 'An owner or admin can set it for every product. Enter it for this one, or add it later.'}</p>
            )}
            <div className="flex flex-wrap gap-2">
              {state === 'error' ? (
                <Button type="button" variant="secondary" size="sm" onClick={maker.retry}>
                  Try again
                </Button>
              ) : null}
              {none && maker.canSet ? (
                <Button ref={setForBrandRef} type="button" variant="secondary" size="sm" onClick={() => setSettingBrand(true)}>
                  Set for the brand
                </Button>
              ) : null}
              <Button type="button" variant="secondary" size="sm" onClick={() => setOwn(true)}>
                {party ? 'Change' : none ? 'Enter for this product' : 'Enter it here'}
              </Button>
            </div>
          </div>
        )}
      </StepGroup>
    </>
  )
}
