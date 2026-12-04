import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { OnboardingForm } from '@/lib/api/endpoints/onboarding';
import { ApiError } from '@/lib/api/core/client';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { type AnswerValues, answerKey, answersBody, invalidAnswers } from '../utils/answers';
import { useSubmitOnboarding } from '../services/clientOnboard.service';
import ClientOnboardFiles from './ClientOnboardFiles';
import ClientOnboardQuestion from './ClientOnboardQuestion';

export default function ClientOnboardForm({
  token,
  form,
}: {
  token: string;
  form: OnboardingForm;
}) {
  const t = useTranslations('clientOnboard');
  const [values, setValues] = useState<AnswerValues>({});
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const submit = useSubmitOnboarding(token);
  const invalid = invalidAnswers(form, values);
  const shown = tried ? invalid : new Set<string>();

  function send() {
    setTried(true);
    if (invalid.size > 0) return;
    submit.mutate({ answers: answersBody(form, values), note: note.trim() || undefined });
  }

  const error = submit.error;
  return (
    <form
      noValidate
      className="space-y-8"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      {form.items.map((item) => (
        <section key={item.itemId} className="space-y-4">
          <h2 className="text-base font-semibold" dir="auto">
            {item.title}
          </h2>
          {item.questions.length === 0 && (
            <p className="text-sm text-muted-foreground">{t('noQuestions')}</p>
          )}
          {item.questions.map((q) => {
            const key = answerKey(item.itemId, q.id);
            return (
              <ClientOnboardQuestion
                key={key}
                id={`q-${item.itemId}-${q.id}`}
                question={q}
                value={values[key] ?? ''}
                invalid={shown.has(key)}
                onChange={(value) => setValues((v) => ({ ...v, [key]: value }))}
              />
            );
          })}
        </section>
      ))}
      <div className="space-y-1.5">
        <Label htmlFor="onboard-note">{t('note')}</Label>
        <Textarea
          id="onboard-note"
          dir="auto"
          rows={4}
          maxLength={5000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <ClientOnboardFiles token={token} files={form.files} readOnly={false} />
      <div className="space-y-2 border-t pt-6">
        {tried && invalid.size > 0 && (
          <p className="text-sm text-destructive-text">{t('fixAnswers')}</p>
        )}
        {error && (
          <p className="text-sm text-destructive-text" dir="auto">
            {error instanceof ApiError && error.status === 400 ? error.message : t('sendFailed')}
          </p>
        )}
        <Button type="submit" disabled={submit.isPending}>
          {t('send')}
        </Button>
      </div>
    </form>
  );
}
