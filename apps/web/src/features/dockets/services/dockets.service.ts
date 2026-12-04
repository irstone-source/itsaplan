import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import {
  type DocketRegisterParams,
  getDocket,
  listProjectDockets,
  verifyDocket,
} from '@/lib/api/endpoints/dockets';
import { getProofDraft, sendProof, type SendProofInput } from '@/lib/api/endpoints/factory';
import { qk } from '@/services/queryKeys';

export function useDocketQuery(docketId: number | null) {
  return useQuery({
    queryKey: qk.docket(docketId ?? 0),
    queryFn: () => getDocket(docketId!),
    enabled: docketId != null,
    retry: false,
  });
}

// Verifying re-reads every attachment on the server, so it runs only when asked for.
export function useDocketVerifyQuery(docketId: number, enabled: boolean) {
  return useQuery({
    queryKey: qk.docketVerify(docketId),
    queryFn: () => verifyDocket(docketId),
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export function useProjectDocketsQuery(projectKey: string | null, params: DocketRegisterParams) {
  return useQuery({
    queryKey: qk.projectDockets(projectKey ?? '', params),
    queryFn: () => listProjectDockets(projectKey!, params),
    enabled: projectKey != null,
    placeholderData: keepPreviousData,
  });
}

// The proof email of an approved docket on an order's packet. Any refusal (not a lead,
// not on an order) hides the button, so it is not retried.
export function useProofDraftQuery(docketId: number, enabled: boolean) {
  return useQuery({
    queryKey: ['docket', docketId, 'proof'],
    queryFn: () => getProofDraft(docketId),
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export function useSendProof(docketId: number) {
  return useMutation({
    mutationFn: (input: SendProofInput) => sendProof(docketId, input),
    meta: { suppressErrorToast: true },
  });
}
