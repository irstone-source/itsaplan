import { request, uploadFile } from '@/lib/api/core/client';

export const ONBOARDING_KINDS = ['text', 'long_text', 'url', 'email', 'choice'] as const;
export type OnboardingKind = (typeof ONBOARDING_KINDS)[number];

// A question a client answers before the work on a packet starts.
export interface OnboardingQuestion {
  id: string;
  label: string;
  kind: OnboardingKind;
  required: boolean;
  options?: string[];
}

export interface OnboardingAnswer {
  itemId: number;
  questionId: string;
  label: string;
  value: string;
}

// The onboarding page of one order, read by its token with no session.
export interface OnboardingForm {
  orderNumber: string;
  company: string;
  customerName: string;
  items: Array<{ itemId: number; title: string; questions: OnboardingQuestion[] }>;
  files: Array<{ filename: string; bytes: number }>;
  submitted: boolean;
  expiresAt: string;
  // The client's order page, where they follow the work once the answers are in.
  orderUrl: string;
}

export interface OnboardingSubmit {
  answers: Array<{ itemId: number; questionId: string; value: string }>;
  note?: string;
}

const path = (token: string) => `/onboarding/${encodeURIComponent(token)}`;

export const getOnboarding = (token: string) => request<OnboardingForm>(path(token));

export const submitOnboarding = (token: string, input: OnboardingSubmit) =>
  request<{ onboardedAt: string; orderUrl: string }>(path(token), {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const uploadOnboardingFile = (token: string, file: File) =>
  uploadFile<{ filename: string; bytes: number }>(`${path(token)}/files`, 'POST', file);

export const getOnboardingSession = (sessionId: string) =>
  request<{ token: string }>(`/onboarding/session/${encodeURIComponent(sessionId)}`);
