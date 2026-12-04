'use client';

import { useTranslations } from 'next-intl';
import { BrandMark, BrandName } from '@/components/brand/Branding';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import FactoryPublicPacket from './components/public/FactoryPublicPacket';
import { usePublicOrderQuery } from './services/factory.service';
import { formatUkDate } from './utils/format';

// A client's view of their order (/order/:token): each packet's state and the proof
// sent for it. No login, and nothing internal: no names, emails, answers or amounts.
export default function OrderPublicPage({ token }: { token: string }) {
  const t = useTranslations('factory.public');
  const { data: order, isPending } = usePublicOrderQuery(token);
  useDocumentTitle(order ? order.number : t('pageTitle'));

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-2xl space-y-8 px-4 py-10">
        <header className="flex items-center gap-3 border-b pb-5">
          <BrandMark className="size-9" />
          <span className="text-lg font-semibold">
            <BrandName />
          </span>
        </header>
        {isPending ? null : !order ? (
          <p className="text-sm text-muted-foreground">{t('notFound')}</p>
        ) : (
          <>
            <div className="space-y-1">
              <h1 className="text-xl font-semibold" dir="auto">
                {t('heading', { number: order.number, company: order.company })}
              </h1>
              <p className="text-sm text-muted-foreground">
                {t('placed', { date: formatUkDate(order.createdAt) })}
              </p>
            </div>
            <ul className="space-y-3">
              {order.packets.map((packet, i) => (
                <FactoryPublicPacket key={i} packet={packet} />
              ))}
            </ul>
            <footer className="border-t pt-4 text-xs text-muted-foreground">{t('footer')}</footer>
          </>
        )}
      </div>
    </main>
  );
}
