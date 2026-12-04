import { useTranslations } from 'next-intl';
import { useProjectQuery } from '@/services/projects.service';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { PacketFields } from '../utils/packet';
import PlaybookQuestionEditor from './PlaybookQuestionEditor';

const NO_OWNER = 'none';

// Owner, checklist, onboarding questions and Stripe price of a playbook item: what an
// order of the item turns into.
export default function PlaybookPacketFields({
  projectKey,
  value,
  onChange,
}: {
  projectKey: string;
  value: PacketFields;
  onChange: (value: PacketFields) => void;
}) {
  const t = useTranslations('factory.packet');
  const { data: project } = useProjectQuery(projectKey);
  const people = project?.assignees.filter((a) => a.kind === 'member') ?? [];
  const set = (patch: Partial<PacketFields>) => onChange({ ...value, ...patch });

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>{t('owner')}</Label>
          <Select
            value={value.ownerUserId ?? NO_OWNER}
            onValueChange={(v) => set({ ownerUserId: v === NO_OWNER ? null : v })}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_OWNER}>{t('clientOwner')}</SelectItem>
              {people.map((p) => (
                <SelectItem key={p.userId} value={p.userId}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="packet-price-id">{t('stripePriceId')}</Label>
          <Input
            id="packet-price-id"
            dir="ltr"
            placeholder="price_..."
            value={value.stripePriceId}
            onChange={(e) => set({ stripePriceId: e.target.value })}
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t('stripePriceHint')}</p>
      <div className="space-y-1.5">
        <Label htmlFor="packet-checklist">{t('checklist')}</Label>
        <Textarea
          id="packet-checklist"
          dir="auto"
          placeholder={t('checklistHint')}
          value={value.checklist}
          onChange={(e) => set({ checklist: e.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label>{t('questions')}</Label>
        <p className="text-xs text-muted-foreground">{t('questionsHint')}</p>
        <PlaybookQuestionEditor
          questions={value.questions}
          onChange={(questions) => set({ questions })}
        />
      </div>
    </div>
  );
}
