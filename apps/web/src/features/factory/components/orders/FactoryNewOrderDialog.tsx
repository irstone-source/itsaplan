import { useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { Plus } from 'lucide-react';
import { useInitiativeOptionsQuery } from '@/services/initiatives.service';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { EMPTY_ORDER, type NewOrderFields, newOrderBody } from '../../utils/newOrder';
import { useCreateOrder } from '../../services/factory.service';
import FactoryOrderItemPicker from './FactoryOrderItemPicker';

const NEW_CLIENT = 'new';

export default function FactoryNewOrderDialog({ projectKey }: { projectKey: string }) {
  const t = useTranslations('factory.newOrder');
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState<NewOrderFields>(EMPTY_ORDER);
  const { data: initiatives } = useInitiativeOptionsQuery(open ? projectKey : null);
  const create = useCreateOrder(projectKey);
  const body = newOrderBody(fields);
  const set = (patch: Partial<NewOrderFields>) => setFields((f) => ({ ...f, ...patch }));
  const field = (key: 'email' | 'name' | 'company' | 'amount' | 'reference') => ({
    id: `new-order-${key}`,
    value: fields[key],
    onChange: (e: { target: { value: string } }) => set({ [key]: e.target.value }),
  });

  function submit() {
    if (!body) return;
    create.mutate(body, {
      onSuccess: (order) => {
        toast.success(t('created', { number: order.number }));
        setFields(EMPTY_ORDER);
        setOpen(false);
      },
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus />
          {t('title')}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>{t('items')}</Label>
            <FactoryOrderItemPicker
              projectKey={projectKey}
              value={fields.itemIds}
              onChange={(itemIds) => set({ itemIds })}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="new-order-email">{t('email')}</Label>
              <Input type="email" dir="ltr" maxLength={320} {...field('email')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-order-name">{t('name')}</Label>
              <Input dir="auto" maxLength={200} {...field('name')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-order-company">{t('company')}</Label>
              <Input dir="auto" maxLength={200} {...field('company')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-order-amount">{t('amount')}</Label>
              <Input inputMode="decimal" placeholder="150" {...field('amount')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-order-reference">{t('reference')}</Label>
              <Input dir="auto" maxLength={100} {...field('reference')} />
            </div>
            <div className="space-y-1.5">
              <Label>{t('client')}</Label>
              <Select
                value={fields.initiativeId || NEW_CLIENT}
                onValueChange={(v) => set({ initiativeId: v === NEW_CLIENT ? '' : v })}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NEW_CLIENT}>{t('clientByEmail')}</SelectItem>
                  {initiatives?.map((i) => (
                    <SelectItem key={i.id} value={String(i.id)}>
                      {i.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t('hint')}</p>
        </div>
        <DialogFooter>
          <Button onClick={submit} disabled={!body || create.isPending}>
            {t('create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
