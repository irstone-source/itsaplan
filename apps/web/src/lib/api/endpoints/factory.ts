import { request } from '@/lib/api/core/client';
import { type Page, type PageParams, pageQuery } from '@/lib/api/core/paging';
import type { OnboardingAnswer } from '@/lib/api/endpoints/onboarding';

export type PacketState = 'waiting' | 'ready' | 'in_progress' | 'done';

export interface OrderPacket {
  issueId: number;
  identifier: string;
  title: string;
  assignee: { id: string; name: string } | null;
  state: PacketState;
  playbookItemId: number | null;
  dockets: Array<{
    id: number;
    number: string | null;
    reviewStatus: 'pending' | 'approved' | 'returned' | null;
    outcome: 'complete' | 'blocked' | null;
    proofSentAt: string | null;
  }>;
}

// A sale: a Stripe checkout or an order a person entered, with its work packets.
export interface Order {
  id: number;
  number: string;
  projectKey: string;
  initiative: { id: number; title: string };
  source: 'stripe' | 'manual';
  customerEmail: string;
  customerName: string;
  company: string;
  amountPence: number | null;
  currency: string;
  reference: string;
  onboardingUrl: string;
  onboardingExpiresAt: string;
  onboardedAt: string | null;
  orderUrl: string;
  answers: OnboardingAnswer[];
  packets: OrderPacket[];
  createdAt: string;
}

export interface NewOrderInput {
  playbookItemIds: number[];
  customerEmail: string;
  customerName?: string;
  company: string;
  amountPence?: number;
  reference?: string;
  initiativeId?: number;
}

// The email the approver reviews before a finished packet is reported to the client.
export interface ProofDraft {
  orderId: number;
  to: string;
  subject: string;
  text: string;
  summary: string;
  hours: number;
  screenshots: number;
  sentAt: string | null;
}

export interface SendProofInput {
  subject: string;
  text: string;
  summary: string;
  includeHours: boolean;
  includeScreenshots: boolean;
}

export interface Proof {
  id: number;
  docketId: number;
  orderId: number;
  to: string;
  sentAt: string;
  includeHours: boolean;
  includeScreenshots: boolean;
}

// The client's view of an order: no assignee, email, answers or amounts.
export interface PublicOrder {
  number: string;
  company: string;
  createdAt: string;
  onboarded: boolean;
  packets: Array<{
    title: string;
    state: PacketState;
    proofs: Array<{
      docketNumber: string;
      sentAt: string;
      summary: string;
      hours: number | null;
      screenshots: Array<{ url: string; filename: string }>;
    }>;
  }>;
}

export const listOrders = (projectKey: string, params: PageParams) =>
  request<Page<Order>>(`/projects/${projectKey}/factory/orders${pageQuery(params)}`);

export const createOrder = (projectKey: string, input: NewOrderInput) =>
  request<Order>(`/projects/${projectKey}/factory/orders`, {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const sendOnboardingLink = (orderId: number) =>
  request<{ sent: true; to: string }>(`/factory/orders/${orderId}/send-onboarding`, {
    method: 'POST',
  });

export const getProofDraft = (docketId: number) =>
  request<ProofDraft>(`/factory/dockets/${docketId}/proof`);

export const sendProof = (docketId: number, input: SendProofInput) =>
  request<Proof>(`/factory/dockets/${docketId}/proof`, {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const getPublicOrder = (token: string) =>
  request<PublicOrder>(`/factory/public/orders/${encodeURIComponent(token)}`);
