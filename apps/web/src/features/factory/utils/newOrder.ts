import type { NewOrderInput } from '@/lib/api/endpoints/factory';

export interface NewOrderFields {
  itemIds: number[];
  email: string;
  name: string;
  company: string;
  amount: string;
  reference: string;
  initiativeId: string;
}

export const EMPTY_ORDER: NewOrderFields = {
  itemIds: [],
  email: '',
  name: '',
  company: '',
  amount: '',
  reference: '',
  initiativeId: '',
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The request body, or null while a required field is missing or a value does not read.
export function newOrderBody(f: NewOrderFields): NewOrderInput | null {
  const email = f.email.trim();
  const company = f.company.trim();
  const amount = f.amount.trim();
  const pence = amount === '' ? undefined : Math.round(Number(amount) * 100);
  if (f.itemIds.length === 0 || f.itemIds.length > 20) return null;
  if (!EMAIL.test(email) || !company) return null;
  if (pence !== undefined && !(Number.isFinite(pence) && pence >= 0)) return null;
  return {
    playbookItemIds: f.itemIds,
    customerEmail: email,
    customerName: f.name.trim() || undefined,
    company,
    amountPence: pence,
    reference: f.reference.trim() || undefined,
    initiativeId: f.initiativeId ? Number(f.initiativeId) : undefined,
  };
}
