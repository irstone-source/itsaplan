import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PageParams } from '@/lib/api/core/paging';
import {
  createOrder,
  getPublicOrder,
  listOrders,
  type NewOrderInput,
  sendOnboardingLink,
} from '@/lib/api/endpoints/factory';
import { listPlaybook } from '@/lib/api/endpoints/playbook';

const ordersKey = (projectKey: string) => ['factoryOrders', projectKey] as const;

export function useOrdersQuery(projectKey: string | null, params: PageParams) {
  return useQuery({
    queryKey: [...ordersKey(projectKey ?? ''), params],
    queryFn: () => listOrders(projectKey!, params),
    enabled: projectKey != null,
    placeholderData: keepPreviousData,
  });
}

// The same key as the playbook page, so both read one cached copy.
export function useOrderItemsQuery(projectKey: string, enabled: boolean) {
  return useQuery({
    queryKey: ['playbook', projectKey],
    queryFn: () => listPlaybook(projectKey),
    enabled,
  });
}

export function useCreateOrder(projectKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: NewOrderInput) => createOrder(projectKey, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ordersKey(projectKey) }),
  });
}

export function useSendOnboardingLink() {
  return useMutation({ mutationFn: sendOnboardingLink });
}

export function usePublicOrderQuery(token: string) {
  return useQuery({
    queryKey: ['factoryPublicOrder', token],
    queryFn: () => getPublicOrder(token),
    retry: false,
  });
}
