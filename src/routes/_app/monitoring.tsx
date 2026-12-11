import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { AlertsPage } from '@/features/monitoring/alerts-page'
import { monitoringSearchSchema, type MonitoringSearch } from '@/features/monitoring/model'

// V2 Week 2 monitoring alerts, behind GET /tenants/me capabilities.monitoring_enabled. Draft
// pending the team's flow review.
export const Route = createFileRoute('/_app/monitoring')({
  staticData: { title: 'Monitoring' },
  validateSearch: monitoringSearchSchema,
  component: MonitoringRoute,
})

function MonitoringRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: '/monitoring' })
  const onSearch = (patch: Partial<MonitoringSearch>, opts: { replace?: boolean } = {}) =>
    void navigate({ search: (s) => ({ ...s, ...patch }), replace: opts.replace ?? false })
  return <AlertsPage search={search} onSearch={onSearch} />
}
