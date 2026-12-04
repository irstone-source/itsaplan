'use client';

import { useTranslations } from 'next-intl';
import { ApiError } from '@/lib/api/core/client';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import ClientOnboardDone from './components/ClientOnboardDone';
import ClientOnboardForm from './components/ClientOnboardForm';
import ClientOnboardFrame from './components/ClientOnboardFrame';
import { useOnboardingFormQuery } from './services/clientOnboard.service';

// The questions a client answers after buying, opened from the link in their order
// email or the Stripe success page. No login: the token is the key.
export default function ClientOnboardPage({ token }: { token: string }) {
  const t = useTranslations('clientOnboard');
  const { data: form, error, isPending } = useOnboardingFormQuery(token);
  const title = form ? t('title', { number: form.orderNumber, company: form.company }) : undefined;
  useDocumentTitle(title ?? t('pageTitle'));

  if (isPending) return <ClientOnboardFrame>{null}</ClientOnboardFrame>;
  if (!form) {
    const expired = error instanceof ApiError && error.status === 410;
    return (
      <ClientOnboardFrame>
        <p className="text-sm text-muted-foreground">{expired ? t('expired') : t('invalid')}</p>
      </ClientOnboardFrame>
    );
  }
  return (
    <ClientOnboardFrame title={title}>
      {form.submitted ? (
        <ClientOnboardDone token={token} form={form} />
      ) : (
        <>
          <p className="text-sm text-muted-foreground" dir="auto">
            {form.customerName ? t('introNamed', { name: form.customerName }) : t('intro')}
          </p>
          <ClientOnboardForm token={token} form={form} />
        </>
      )}
    </ClientOnboardFrame>
  );
}
