import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getOnboarding,
  getOnboardingSession,
  type OnboardingSubmit,
  submitOnboarding,
  uploadOnboardingFile,
} from '@/lib/api/endpoints/onboarding';

const formKey = (token: string) => ['clientOnboard', token] as const;

export function useOnboardingFormQuery(token: string) {
  return useQuery({
    queryKey: formKey(token),
    queryFn: () => getOnboarding(token),
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export function useSubmitOnboarding(token: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: OnboardingSubmit) => submitOnboarding(token, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: formKey(token) }),
    meta: { suppressErrorToast: true },
  });
}

export function useUploadOnboardingFile(token: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => uploadOnboardingFile(token, file),
    onSuccess: () => qc.invalidateQueries({ queryKey: formKey(token) }),
    meta: { suppressErrorToast: true },
  });
}

// The order of a Stripe checkout can arrive a few seconds after the buyer lands on the
// success page, so a miss is asked again every 2 seconds, 10 times in all.
export function useOnboardingSessionQuery(sessionId: string) {
  return useQuery({
    queryKey: ['clientOnboard', 'session', sessionId],
    queryFn: () => getOnboardingSession(sessionId),
    retry: 9,
    retryDelay: 2000,
    refetchOnWindowFocus: false,
  });
}
