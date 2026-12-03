import { useTranslations } from 'next-intl';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/utils/dates';
import { currentWeekStart, shiftWeek } from '../utils/week';

export default function TimeWeekPicker({
  weekStart,
  onChange,
}: {
  weekStart: string;
  onChange: (weekStart: string) => void;
}) {
  const t = useTranslations('timecap.week');
  const atCurrent = weekStart >= currentWeekStart();
  return (
    <div className="flex items-center gap-2">
      <Button
        variant="outline"
        size="icon-sm"
        aria-label={t('previous')}
        onClick={() => onChange(shiftWeek(weekStart, -1))}
      >
        <ChevronLeft className="rtl:rotate-180" />
      </Button>
      <span className="text-sm tabular-nums">{t('of', { date: formatDate(weekStart) })}</span>
      <Button
        variant="outline"
        size="icon-sm"
        aria-label={t('next')}
        disabled={atCurrent}
        onClick={() => onChange(shiftWeek(weekStart, 1))}
      >
        <ChevronRight className="rtl:rotate-180" />
      </Button>
    </div>
  );
}
