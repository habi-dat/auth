import { requireAdmin } from '@habidat/auth/session'
import { Loader2 } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
import { Suspense } from 'react'
import { ListPageLayout } from '@/components/layout/list-page-layout'
import { RetryFailedLdapButton } from '@/components/sync/retry-failed-ldap-button'
import { SyncTable } from '@/components/sync/sync-table'
import { countFailedLdapSyncs, getSyncEvents } from '@/lib/sync/get-sync-events'

async function SyncTableWrapper() {
  const events = await getSyncEvents({ limit: 200 })
  return <SyncTable events={events} />
}

export default async function SyncPage() {
  const t = await getTranslations('sync')
  await requireAdmin()
  const failedLdapCount = await countFailedLdapSyncs()

  return (
    <ListPageLayout
      title={t('title')}
      description={t('description')}
      actions={<RetryFailedLdapButton failedCount={failedLdapCount} />}
    >
      <Suspense
        fallback={
          <div className="flex justify-center py-8">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        }
      >
        <SyncTableWrapper />
      </Suspense>
    </ListPageLayout>
  )
}
