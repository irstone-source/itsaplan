import type { TeamTimeMember } from '@/lib/api/endpoints/timecap';
import { TableCell, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { formatHoursMinutes } from '../utils/week';

const unplannedTone = (percent: number) =>
  percent >= 40
    ? 'text-red-600 dark:text-red-400'
    : percent >= 25
      ? 'text-amber-600 dark:text-amber-400'
      : '';

export default function TimeTeamWeekRow({ member }: { member: TeamTimeMember }) {
  const { week } = member;
  const hours = [
    week.sessionSeconds,
    week.sweptSeconds,
    week.newWorkSeconds,
    week.internalSeconds,
    week.unclearSeconds,
  ];
  return (
    <TableRow>
      <TableCell className="truncate" dir="auto">
        {member.name}
      </TableCell>
      {hours.map((seconds, i) => (
        <TableCell key={i} className="text-end tabular-nums">
          {formatHoursMinutes(seconds)}
        </TableCell>
      ))}
      <TableCell
        className={cn(
          'text-end font-medium tabular-nums',
          week.unplannedPercent != null && unplannedTone(week.unplannedPercent),
        )}
      >
        {week.unplannedPercent == null ? '-' : `${week.unplannedPercent}%`}
      </TableCell>
    </TableRow>
  );
}
