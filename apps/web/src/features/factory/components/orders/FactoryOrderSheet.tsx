import { useTranslations } from 'next-intl';
import type { Order } from '@/lib/api/endpoints/factory';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { formatAmount, formatUkDate } from '../../utils/format';
import FactoryOrderLinks from './FactoryOrderLinks';
import FactoryOrderPackets from './FactoryOrderPackets';

export default function FactoryOrderSheet({
  order,
  canEdit,
  onClose,
}: {
  order: Order | null;
  canEdit: boolean;
  onClose: () => void;
}) {
  const t = useTranslations('factory.orders');
  return (
    <Sheet open={order != null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
        {order && (
          <>
            <SheetHeader>
              <SheetTitle dir="auto">
                {order.number} · {order.company}
              </SheetTitle>
              <SheetDescription>
                {t(`source.${order.source}`)} · {formatUkDate(order.createdAt)}
                {order.reference && ` · ${order.reference}`}
              </SheetDescription>
            </SheetHeader>
            <div className="space-y-6 px-4 pb-6">
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                <dt className="text-muted-foreground">{t('customer')}</dt>
                <dd dir="auto">{order.customerName || '-'}</dd>
                <dt className="text-muted-foreground">{t('email')}</dt>
                <dd dir="ltr" className="text-start">
                  {order.customerEmail}
                </dd>
                <dt className="text-muted-foreground">{t('client')}</dt>
                <dd dir="auto">{order.initiative.title}</dd>
                <dt className="text-muted-foreground">{t('amount')}</dt>
                <dd>
                  {order.amountPence != null
                    ? formatAmount(order.amountPence, order.currency)
                    : '-'}
                </dd>
                <dt className="text-muted-foreground">{t('onboarding')}</dt>
                <dd>
                  {order.onboardedAt
                    ? t('onboardedOn', { date: formatUkDate(order.onboardedAt) })
                    : t('waitingUntil', { date: formatUkDate(order.onboardingExpiresAt) })}
                </dd>
              </dl>
              <FactoryOrderLinks order={order} canEdit={canEdit} />
              {order.answers.length > 0 && (
                <section className="space-y-2">
                  <h3 className="text-sm font-medium">{t('answers')}</h3>
                  <dl className="space-y-2 text-sm">
                    {order.answers.map((a) => (
                      <div key={`${a.itemId}:${a.questionId}`}>
                        <dt className="text-muted-foreground" dir="auto">
                          {a.label}
                        </dt>
                        <dd className="whitespace-pre-wrap" dir="auto">
                          {a.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              )}
              <section className="space-y-2">
                <h3 className="text-sm font-medium">{t('packets')}</h3>
                <FactoryOrderPackets packets={order.packets} />
              </section>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
