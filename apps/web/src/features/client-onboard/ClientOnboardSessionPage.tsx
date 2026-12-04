'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import ClientOnboardFrame from './components/ClientOnboardFrame';
import { useOnboardingSessionQuery } from './services/clientOnboard.service';

// Where Stripe sends a buyer after paying. Waits for the order to arrive, then opens
// its onboarding page.
export default function ClientOnboardSessionPage({ sessionId }: { sessionId: string }) {
  const t = useTranslations('clientOnboard');
  const router = useRouter();
  const { data, isError } = useOnboardingSessionQuery(sessionId);
  useDocumentTitle(t('pageTitle'));

  useEffect(() => {
    if (data) router.replace(`/onboard/${encodeURIComponent(data.token)}`);
  }, [data, router]);

  return (
    <ClientOnboardFrame>
      {isError ? (
        <p className="text-sm">{t('paymentReceived')}</p>
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          {t('waiting')}
        </p>
      )}
    </ClientOnboardFrame>
  );
}
