import { useTranslations } from 'next-intl';
import type { PublicOrder } from '@/lib/api/endpoints/factory';
import { mediaUrl } from '@/lib/api/core/media';
import { formatUkDate } from '../../utils/format';
import FactoryStateChip from '../FactoryStateChip';

export default function FactoryPublicPacket({
  packet,
}: {
  packet: PublicOrder['packets'][number];
}) {
  const t = useTranslations('factory.public');
  return (
    <li className="space-y-3 rounded-lg border p-4">
      <div className="flex items-start justify-between gap-3">
        <h2 className="font-medium" dir="auto">
          {packet.title}
        </h2>
        <FactoryStateChip state={packet.state} />
      </div>
      {packet.proofs.map((proof) => (
        <div key={proof.docketNumber} className="space-y-2 border-t pt-3 text-sm">
          <p className="text-xs text-muted-foreground">
            {t('proofLine', { date: formatUkDate(proof.sentAt), number: proof.docketNumber })}
          </p>
          <p className="whitespace-pre-wrap" dir="auto">
            {proof.summary}
          </p>
          {proof.hours != null && (
            <p className="text-muted-foreground">{t('hours', { hours: proof.hours })}</p>
          )}
          {proof.screenshots.length > 0 && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {proof.screenshots.map((s) => (
                <a key={s.url} href={mediaUrl(s.url)} target="_blank" rel="noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element -- served by the api media route */}
                  <img src={mediaUrl(s.url)} alt={s.filename} className="w-full rounded border" />
                </a>
              ))}
            </div>
          )}
        </div>
      ))}
    </li>
  );
}
