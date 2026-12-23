import { createFileRoute, Link } from '@tanstack/react-router'
import { Icon } from '@/components/la/icons'
import { Page, PageHeader } from '@/components/app/page-header'
import { Button } from '@/components/ui/button'
import { ImportsHistory } from '@/features/imports/imports-history'
import { Can } from '@/lib/permissions'

export const Route = createFileRoute('/_app/imports/')({ staticData: { title: 'Uploads' }, component: ImportsPage })

function ImportsPage() {
  return (
    <Page>
      <PageHeader
        title="Uploads"
        description="Your spreadsheets, their progress and row results."
        actions={
          <Can action="product:import">
            <Button asChild>
              <Link to="/imports/new">
                <Icon name="upload" size={16} data-icon="inline-start" />
                Upload a spreadsheet
              </Link>
            </Button>
          </Can>
        }
      />
      <ImportsHistory />
    </Page>
  )
}
