import { useTranslations } from 'next-intl';
import type { PacketState } from '@/lib/api/endpoints/factory';
import { cn } from '@/lib/utils';

const TONE: Record<PacketState, string> = {
  waiting: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  ready: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  in_progress: 'border-primary/30 bg-primary/10 text-foreground',
  done: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
};

export default function FactoryStateChip({ state }: { state: PacketState }) {
  const t = useTranslations('factory.state');
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs font-medium',
        TONE[state],
      )}
    >
      {t(state)}
    </span>
  );
}
