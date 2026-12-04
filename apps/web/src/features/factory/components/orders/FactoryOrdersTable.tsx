import { useTranslations } from 'next-intl';
import type { Order } from '@/lib/api/endpoints/factory';
import { formatUkDate } from '../../utils/format';

export default function FactoryOrdersTable({
  orders,
  onOpen,
}: {
  orders: Order[];
  onOpen: (order: Order) => void;
}) {
  const t = useTranslations('factory.orders');
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="px-4 py-2 text-start font-normal">{t('number')}</th>
            <th className="px-2 py-2 text-start font-normal">{t('company')}</th>
            <th className="px-2 py-2 text-start font-normal">{t('sourceHeading')}</th>
            <th className="px-2 py-2 text-start font-normal">{t('created')}</th>
            <th className="px-2 py-2 text-start font-normal">{t('onboarding')}</th>
            <th className="px-4 py-2 text-end font-normal">{t('done')}</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((o) => (
            <tr
              key={o.id}
              tabIndex={0}
              className="cursor-pointer border-t hover:bg-muted/50"
              onClick={() => onOpen(o)}
              onKeyDown={(e) => e.key === 'Enter' && onOpen(o)}
            >
              <td className="px-4 py-2 font-mono" dir="ltr">
                {o.number}
              </td>
              <td className="px-2 py-2" dir="auto">
                {o.company}
              </td>
              <td className="px-2 py-2">{t(`source.${o.source}`)}</td>
              <td className="px-2 py-2 tabular-nums">{formatUkDate(o.createdAt)}</td>
              <td className="px-2 py-2">
                {o.onboardedAt ? t('onboarded') : t('waitingForAnswers')}
              </td>
              <td className="px-4 py-2 text-end tabular-nums">
                {t('doneOf', {
                  done: o.packets.filter((p) => p.state === 'done').length,
                  total: o.packets.length,
                })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
