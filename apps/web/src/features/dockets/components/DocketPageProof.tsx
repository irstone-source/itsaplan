import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { MailCheck } from 'lucide-react';
import type { Docket } from '@/lib/api/endpoints/dockets';
import { formatUkDateTime } from '@/utils/docketTime';
import { useProofDraftQuery } from '../services/dockets.service';
import DocketPageProofDialog from './DocketPageProofDialog';

// "Send proof to client" for a lead, once the docket of an order's packet is approved.
export default function DocketPageProof({ docket }: { docket: Docket }) {
  const t = useTranslations('factory.proof');
  const { data: draft } = useProofDraftQuery(docket.id, docket.canSendProof);
  const [justSent, setSent] = useState<{ to: string; sentAt: string } | 'earlier' | null>(null);

  if (!docket.canSendProof || !draft) return null;
  const sent = justSent ?? (draft.sentAt ? { to: draft.to, sentAt: draft.sentAt } : null);
  return (
    <div className="flex items-center justify-end gap-2 text-sm print:hidden">
      {sent ? (
        <p className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
          <MailCheck className="size-4" aria-hidden />
          {sent === 'earlier'
            ? t('sentEarlier', { email: draft.to })
            : t('sent', { email: sent.to, date: formatUkDateTime(sent.sentAt) })}
        </p>
      ) : (
        <DocketPageProofDialog
          docketId={docket.id}
          draft={draft}
          onSent={(proof) => setSent({ to: proof.to, sentAt: proof.sentAt })}
          onAlreadySent={() => setSent('earlier')}
        />
      )}
    </div>
  );
}
