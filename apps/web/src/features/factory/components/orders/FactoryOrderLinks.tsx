import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { Copy, Mail } from 'lucide-react';
import type { Order } from '@/lib/api/endpoints/factory';
import { Button } from '@/components/ui/button';
import { useSendOnboardingLink } from '../../services/factory.service';

export default function FactoryOrderLinks({ order, canEdit }: { order: Order; canEdit: boolean }) {
  const t = useTranslations('factory.orders');
  const send = useSendOnboardingLink();

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t('copied'));
    } catch {
      toast.error(t('copyFailed'));
    }
  }

  return (
    <div className="flex flex-wrap gap-2">
      {!order.onboardedAt && (
        <Button variant="outline" size="sm" onClick={() => void copy(order.onboardingUrl)}>
          <Copy />
          {t('copyOnboarding')}
        </Button>
      )}
      {!order.onboardedAt && canEdit && (
        <Button
          variant="outline"
          size="sm"
          disabled={send.isPending}
          onClick={() =>
            send.mutate(order.id, {
              onSuccess: ({ to }) => toast.success(t('onboardingSent', { email: to })),
            })
          }
        >
          <Mail />
          {t('sendOnboarding', { email: order.customerEmail })}
        </Button>
      )}
      <Button variant="outline" size="sm" onClick={() => void copy(order.orderUrl)}>
        <Copy />
        {t('copyOrderPage')}
      </Button>
    </div>
  );
}
