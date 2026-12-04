import { useTranslations } from 'next-intl';
import type { Docket } from '@/lib/api/endpoints/dockets';

export default function DocketPageSummary({ docket }: { docket: Docket }) {
  const t = useTranslations('dockets');
  if (!docket.summary) return null;
  return (
    <section className="break-inside-avoid space-y-2">
      <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {t('summary')}
      </h2>
      <p dir="auto" className="text-sm whitespace-pre-wrap">
        {docket.summary}
      </p>
    </section>
  );
}
