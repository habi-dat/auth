'use client'

import { RefreshCw } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useAction } from 'next-safe-action/hooks'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/components/ui/use-toast'
import { retryFailedLdapSyncsAction } from '@/lib/actions/sync-actions'

export function RetryFailedLdapButton({ failedCount }: { failedCount: number }) {
  const t = useTranslations('sync')
  const tCommon = useTranslations('common')
  const { toast } = useToast()
  const router = useRouter()
  const [open, setOpen] = useState(false)

  const retryAction = useAction(retryFailedLdapSyncsAction, {
    onSuccess: ({ data }) => {
      setOpen(false)
      if (data) toast({ title: t('retryQueuedTitle'), description: t('retryQueued', { ...data }) })
      router.refresh()
    },
    onError: ({ error }) => {
      toast({
        variant: 'destructive',
        title: t('retryError'),
        description: error.serverError || tCommon('errorGeneric'),
      })
    },
  })

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} disabled={failedCount === 0}>
        <RefreshCw className="h-4 w-4" />
        {t('retryFailedLdap', { count: failedCount })}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('retryConfirmTitle')}
        description={t('retryConfirmDescription', { count: failedCount })}
        confirmLabel={t('retryConfirm')}
        cancelLabel={tCommon('cancel')}
        variant="default"
        onConfirm={() => retryAction.execute()}
        isPending={retryAction.isPending}
      />
    </>
  )
}
