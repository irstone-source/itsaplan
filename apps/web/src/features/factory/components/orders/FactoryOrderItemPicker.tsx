import { useTranslations } from 'next-intl';
import { Checkbox } from '@/components/ui/checkbox';
import { formatPence } from '@/utils/money';
import { useOrderItemsQuery } from '../../services/factory.service';

// Every active playbook item of the project, grouped by the initiative it sits under.
export default function FactoryOrderItemPicker({
  projectKey,
  value,
  onChange,
}: {
  projectKey: string;
  value: number[];
  onChange: (ids: number[]) => void;
}) {
  const t = useTranslations('factory.newOrder');
  const { data: groups } = useOrderItemsQuery(projectKey, true);
  const toggle = (id: number, on: boolean) =>
    onChange(on ? [...value, id] : value.filter((v) => v !== id));
  const shown = groups
    ?.map((g) => ({ ...g, items: g.items.filter((i) => i.active) }))
    .filter((g) => g.items.length > 0);

  if (shown?.length === 0) return <p className="text-sm text-muted-foreground">{t('noItems')}</p>;
  return (
    <div className="max-h-60 space-y-3 overflow-y-auto rounded-md border p-3">
      {shown?.map((g) => (
        <div key={g.initiativeId} className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground" dir="auto">
            {g.title}
          </p>
          {g.items.map((item) => (
            <label key={item.id} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={value.includes(item.id)}
                onCheckedChange={(on) => toggle(item.id, on === true)}
              />
              <span className="flex-1" dir="auto">
                {item.title}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {formatPence(item.pricePence)}
              </span>
            </label>
          ))}
        </div>
      ))}
    </div>
  );
}
