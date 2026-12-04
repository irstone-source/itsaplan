import { useTranslations } from 'next-intl';
import type { OnboardingForm } from '@/lib/api/endpoints/onboarding';
import ClientOnboardFiles from './ClientOnboardFiles';

export default function ClientOnboardDone({
  token,
  form,
}: {
  token: string;
  form: OnboardingForm;
}) {
  const t = useTranslations('clientOnboard');
  return (
    <div className="space-y-6">
      <p className="text-base">{t('thanks')}</p>
      <p className="text-sm">
        {t('followHere')}{' '}
        <a href={form.orderUrl} className="font-medium text-primary underline underline-offset-4">
          {t('orderPage')}
        </a>
      </p>
      {form.files.length > 0 && <ClientOnboardFiles token={token} files={form.files} readOnly />}
    </div>
  );
}
