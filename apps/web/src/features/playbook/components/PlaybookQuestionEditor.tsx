import { useTranslations } from 'next-intl';
import { Plus, Trash2 } from 'lucide-react';
import {
  ONBOARDING_KINDS,
  type OnboardingKind,
  type OnboardingQuestion,
} from '@/lib/api/endpoints/onboarding';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { nextQuestionId } from '../utils/packet';

const MAX_QUESTIONS = 20;

// The questions a client answers on the onboarding page before the packet starts.
export default function PlaybookQuestionEditor({
  questions,
  onChange,
}: {
  questions: OnboardingQuestion[];
  onChange: (questions: OnboardingQuestion[]) => void;
}) {
  const t = useTranslations('factory.packet');
  const set = (index: number, patch: Partial<OnboardingQuestion>) =>
    onChange(questions.map((q, i) => (i === index ? { ...q, ...patch } : q)));

  return (
    <div className="space-y-3">
      {questions.map((q, index) => (
        <div key={q.id} className="space-y-2 rounded-md border p-3">
          <div className="flex gap-2">
            <Input
              dir="auto"
              aria-label={t('questionLabel')}
              placeholder={t('questionLabel')}
              value={q.label}
              maxLength={200}
              onChange={(e) => set(index, { label: e.target.value })}
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('removeQuestion')}
              onClick={() => onChange(questions.filter((_, i) => i !== index))}
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Select value={q.kind} onValueChange={(v) => set(index, { kind: v as OnboardingKind })}>
              <SelectTrigger size="sm" className="w-40" aria-label={t('kind')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ONBOARDING_KINDS.map((k) => (
                  <SelectItem key={k} value={k}>
                    {t(`kinds.${k}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Label className="flex items-center gap-2 font-normal">
              <Checkbox
                checked={q.required}
                onCheckedChange={(v) => set(index, { required: v === true })}
              />
              {t('required')}
            </Label>
          </div>
          {q.kind === 'choice' && (
            <Textarea
              dir="auto"
              aria-label={t('options')}
              placeholder={t('optionsHint')}
              value={(q.options ?? []).join('\n')}
              onChange={(e) => set(index, { options: e.target.value.split('\n').slice(0, 20) })}
            />
          )}
        </div>
      ))}
      {questions.length < MAX_QUESTIONS && (
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            onChange([
              ...questions,
              { id: nextQuestionId(questions), label: '', kind: 'text', required: true },
            ])
          }
        >
          <Plus />
          {t('addQuestion')}
        </Button>
      )}
    </div>
  );
}
