import { t } from 'elysia';
import { OnboardingQuestion } from '#modules/playbook/model';

export const onboardingTokenParams = t.Object({
  token: t.String({ minLength: 1, maxLength: 200 }),
});

export const onboardingSessionParams = t.Object({
  sessionId: t.String({ minLength: 1, maxLength: 300 }),
});

const OnboardingFile = t.Object({ filename: t.String(), bytes: t.Number() });

export const OnboardingFormResponse = t.Object({
  orderNumber: t.String(),
  company: t.String(),
  customerName: t.String(),
  items: t.Array(
    t.Object({
      itemId: t.Number(),
      title: t.String(),
      questions: t.Array(OnboardingQuestion),
    }),
  ),
  files: t.Array(OnboardingFile),
  submitted: t.Boolean(),
  expiresAt: t.String({ format: 'date-time' }),
  orderUrl: t.String(),
});

export const submitOnboardingBody = t.Object({
  answers: t.Array(
    t.Object({
      itemId: t.Integer(),
      questionId: t.String({ maxLength: 40 }),
      value: t.String({ maxLength: 5000 }),
    }),
    { maxItems: 400 },
  ),
  note: t.Optional(t.String({ maxLength: 5000 })),
});

export const SubmitOnboardingResponse = t.Object({
  onboardedAt: t.String({ format: 'date-time' }),
  orderUrl: t.String(),
});

export const uploadOnboardingFileBody = t.Object({ file: t.File() });

export const OnboardingFileResponse = OnboardingFile;

export const OnboardingSessionResponse = t.Object({ token: t.String() });
