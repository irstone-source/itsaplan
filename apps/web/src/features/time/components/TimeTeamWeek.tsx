import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Table, TableBody, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useTeamTime } from '../services/time.service';
import { currentWeekStart } from '../utils/week';
import TimeTeamWeekRow from './TimeTeamWeekRow';
import TimeWeekPicker from './TimeWeekPicker';

const COLUMNS = ['sessions', 'swept', 'newWork', 'internal', 'unclear', 'unplanned'] as const;

// For owners: where each member's recorded time went in one week.
export default function TimeTeamWeek({ projectKey }: { projectKey: string }) {
  const t = useTranslations('timecap.week');
  const [weekStart, setWeekStart] = useState(currentWeekStart);
  const { data: members } = useTeamTime(
    projectKey,
    weekStart === currentWeekStart() ? null : weekStart,
  );

  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{t('title')}</h2>
        <TimeWeekPicker weekStart={weekStart} onChange={setWeekStart} />
      </div>
      <p className="text-xs text-muted-foreground">{t('description')}</p>
      {members && members.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('empty')}</p>
      )}
      {members && members.length > 0 && (
        <div className="overflow-x-auto rounded-md border">
          <Table className="min-w-[720px]">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="text-xs font-medium text-muted-foreground">
                  {t('person')}
                </TableHead>
                {COLUMNS.map((column) => (
                  <TableHead
                    key={column}
                    className="text-end text-xs font-medium text-muted-foreground"
                  >
                    {t(`columns.${column}`)}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.map((m) => (
                <TimeTeamWeekRow key={m.userId} member={m} />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
