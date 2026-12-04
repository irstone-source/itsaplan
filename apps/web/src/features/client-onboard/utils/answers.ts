import type { OnboardingForm } from '@/lib/api/endpoints/onboarding';

// The client's answers, keyed by `${itemId}:${questionId}`.
export type AnswerValues = Record<string, string>;

export const answerKey = (itemId: number, questionId: string) => `${itemId}:${questionId}`;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isWebAddress(value: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

// The questions the form cannot be sent with: a required one left empty, or a web
// address or email that does not read as one. The server checks the same again.
export function invalidAnswers(form: OnboardingForm, values: AnswerValues): Set<string> {
  const invalid = new Set<string>();
  for (const item of form.items) {
    for (const q of item.questions) {
      const key = answerKey(item.itemId, q.id);
      const value = (values[key] ?? '').trim();
      if (!value) {
        if (q.required) invalid.add(key);
        continue;
      }
      if (q.kind === 'url' && !isWebAddress(value)) invalid.add(key);
      if (q.kind === 'email' && !EMAIL.test(value)) invalid.add(key);
    }
  }
  return invalid;
}

export function answersBody(form: OnboardingForm, values: AnswerValues) {
  return form.items.flatMap((item) =>
    item.questions
      .map((q) => ({
        itemId: item.itemId,
        questionId: q.id,
        value: (values[answerKey(item.itemId, q.id)] ?? '').trim(),
      }))
      .filter((a) => a.value !== ''),
  );
}
