import type { OnboardingQuestion } from '@/lib/api/endpoints/onboarding';
import type { PlaybookItem, PlaybookItemInput } from '@/lib/api/endpoints/playbook';

// The work packet settings of a playbook item as the dialog edits them.
export interface PacketFields {
  ownerUserId: string | null;
  checklist: string;
  stripePriceId: string;
  questions: OnboardingQuestion[];
}

export const EMPTY_PACKET: PacketFields = {
  ownerUserId: null,
  checklist: '',
  stripePriceId: '',
  questions: [],
};

export function packetOf(item: PlaybookItem): PacketFields {
  return {
    ownerUserId: item.ownerUserId,
    checklist: item.checklist.join('\n'),
    stripePriceId: item.stripePriceId ?? '',
    questions: item.onboardingQuestions,
  };
}

export function packetInput(fields: PacketFields): PlaybookItemInput {
  return {
    ownerUserId: fields.ownerUserId,
    checklist: fields.checklist
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
    stripePriceId: fields.stripePriceId.trim() || null,
    onboardingQuestions: fields.questions.map((q) => ({
      ...q,
      label: q.label.trim(),
      options:
        q.kind === 'choice' ? (q.options ?? []).map((o) => o.trim()).filter(Boolean) : undefined,
    })),
  };
}

// The id of a new question: q1, q2, ... the first one the item does not use yet. Ids stay
// fixed when a label is edited.
export function nextQuestionId(questions: OnboardingQuestion[]): string {
  const used = new Set(questions.map((q) => q.id));
  let n = 1;
  while (used.has(`q${n}`)) n += 1;
  return `q${n}`;
}

// Why the fields cannot be saved, as a message key, or null when they can.
export function packetProblem(fields: PacketFields): 'priceId' | 'question' | 'options' | null {
  const price = fields.stripePriceId.trim();
  if (price && !/^price_[A-Za-z0-9]+$/.test(price)) return 'priceId';
  for (const q of fields.questions) {
    if (!q.label.trim()) return 'question';
    if (q.kind === 'choice' && !(q.options ?? []).some((o) => o.trim())) return 'options';
  }
  return null;
}
