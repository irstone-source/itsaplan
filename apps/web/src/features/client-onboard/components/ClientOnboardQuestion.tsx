import { useTranslations } from 'next-intl';
import type { OnboardingQuestion } from '@/lib/api/endpoints/onboarding';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

export default function ClientOnboardQuestion({
  id,
  question,
  value,
  invalid,
  onChange,
}: {
  id: string;
  question: OnboardingQuestion;
  value: string;
  invalid: boolean;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('clientOnboard');
  const label = (
    <span className="flex items-baseline gap-2">
      <span dir="auto">{question.label}</span>
      {question.required && (
        <span className="text-xs font-normal text-muted-foreground">{t('required')}</span>
      )}
    </span>
  );

  if (question.kind === 'choice') {
    return (
      <fieldset className="space-y-2" aria-invalid={invalid || undefined}>
        <legend className="text-sm font-medium">{label}</legend>
        {(question.options ?? []).map((option) => (
          <label key={option} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name={id}
              value={option}
              checked={value === option}
              onChange={() => onChange(option)}
              className="size-4 accent-primary"
            />
            <span dir="auto">{option}</span>
          </label>
        ))}
        {invalid && <p className="text-xs text-destructive-text">{t('pickOne')}</p>}
      </fieldset>
    );
  }

  const shared = {
    id,
    value,
    dir: 'auto' as const,
    maxLength: 5000,
    'aria-invalid': invalid || undefined,
    onChange: (e: { target: { value: string } }) => onChange(e.target.value),
  };
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {question.kind === 'long_text' ? (
        <Textarea {...shared} rows={4} />
      ) : (
        <Input
          {...shared}
          type={question.kind === 'email' ? 'email' : question.kind === 'url' ? 'url' : 'text'}
          placeholder={question.kind === 'url' ? 'https://' : undefined}
        />
      )}
      {invalid && (
        <p className="text-xs text-destructive-text">
          {!value.trim() ? t('missing') : question.kind === 'url' ? t('badUrl') : t('badEmail')}
        </p>
      )}
    </div>
  );
}
