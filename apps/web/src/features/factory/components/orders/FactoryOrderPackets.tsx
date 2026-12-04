import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { Order } from '@/lib/api/endpoints/factory';
import { docketPath, issueByIdPath } from '@/utils/paths';
import { formatUkDate } from '../../utils/format';
import FactoryStateChip from '../FactoryStateChip';

export default function FactoryOrderPackets({ packets }: { packets: Order['packets'] }) {
  const t = useTranslations('factory.orders');
  return (
    <ul className="space-y-2">
      {packets.map((p) => (
        <li key={p.issueId} className="space-y-1.5 rounded-md border p-3 text-sm">
          <div className="flex items-start justify-between gap-2">
            <Link href={issueByIdPath(p.issueId)} className="hover:underline" dir="auto">
              <span className="me-2 font-mono text-xs text-muted-foreground" dir="ltr">
                {p.identifier}
              </span>
              {p.title}
            </Link>
            <FactoryStateChip state={p.state} />
          </div>
          <p className="text-xs text-muted-foreground">
            {p.assignee ? p.assignee.name : t('unassigned')}
          </p>
          {p.dockets.map((d) => (
            <p key={d.id} className="flex flex-wrap gap-x-3 text-xs">
              <Link href={docketPath(d.id)} className="font-mono hover:underline" dir="ltr">
                {d.number ?? t('draftDocket')}
              </Link>
              <span>{t(`review.${d.reviewStatus ?? 'none'}`)}</span>
              <span className="text-muted-foreground">
                {d.proofSentAt
                  ? t('proofSent', { date: formatUkDate(d.proofSentAt) })
                  : t('proofNotSent')}
              </span>
            </p>
          ))}
        </li>
      ))}
    </ul>
  );
}
