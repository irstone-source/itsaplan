import { createHmac, timingSafeEqual } from 'node:crypto';
import { db, playbookItem } from '@repo/db';
import { and, eq, inArray } from 'drizzle-orm';
import { HttpError } from '#shared/lib';
import { getProjectById } from '#modules/projects/service';
import { selectItems } from '#modules/playbook/service';
import { createOrder } from './orders';

// Stripe signs `${t}.${rawBody}` with the whsec_ string itself, not its decoded bytes.
const TOLERANCE_SECONDS = 300;

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length || left.length === 0) return false;
  return timingSafeEqual(left, right);
}

export function stripeSignatureHeader(secret: string, payload: string, timestamp: number): string {
  const v1 = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex');
  return `t=${timestamp},v1=${v1}`;
}

export function verifyStripeSignature(
  secret: string,
  payload: string,
  header: string | undefined,
  now = Date.now(),
): boolean {
  if (!secret || !header) return false;
  const parts = header.split(',').map((part) => part.trim());
  const timestamp = parts.find((part) => part.startsWith('t='))?.slice(2);
  const signatures = parts.filter((part) => part.startsWith('v1=')).map((part) => part.slice(3));
  const ts = Number(timestamp);
  if (!timestamp || !Number.isFinite(ts) || signatures.length === 0) return false;
  if (Math.abs(now / 1000 - ts) > TOLERANCE_SECONDS) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex');
  return signatures.some((signature) => safeEqual(signature, expected));
}

const liveRefused = () => new HttpError(400, 'Stripe live mode is refused', 'live_mode_refused');

interface CheckoutSession {
  id: string;
  livemode?: boolean;
  payment_status?: string;
  amount_total?: number | null;
  currency?: string | null;
  customer_details?: { email?: string | null; name?: string | null } | null;
  metadata?: Record<string, string> | null;
}

async function linePriceIds(sessionId: string, key: string): Promise<string[]> {
  const base = (process.env.STRIPE_API_BASE ?? 'https://api.stripe.com').replace(/\/+$/, '');
  let res: Response;
  try {
    res = await fetch(
      `${base}/v1/checkout/sessions/${encodeURIComponent(sessionId)}/line_items?limit=100`,
      { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000) },
    );
  } catch {
    throw new HttpError(502, 'Could not read the line items from Stripe');
  }
  if (!res.ok) throw new HttpError(502, `Stripe answered ${res.status} for the line items`);
  const body = (await res.json()) as { data?: Array<{ price?: { id?: string } | null }> };
  return [...new Set((body.data ?? []).map((l) => l.price?.id).filter((id): id is string => !!id))];
}

// The Stripe webhook: a paid checkout session becomes an order. Test mode only; no email
// is sent from here.
export async function receiveStripeEvent(
  body: string,
  signature: string | undefined,
): Promise<'order' | 'duplicate' | 'ignored'> {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new HttpError(503, 'The Stripe webhook is not configured');
  const key = process.env.STRIPE_SECRET_KEY ?? '';
  if (key && !/^(sk|rk)_test_/.test(key)) throw liveRefused();
  if (!verifyStripeSignature(secret, body, signature))
    throw new HttpError(400, 'Invalid Stripe signature');

  let event: { id?: string; type?: string; livemode?: boolean; data?: { object?: unknown } };
  try {
    event = JSON.parse(body);
  } catch {
    throw new HttpError(400, 'Invalid JSON payload');
  }
  const session = (event.data?.object ?? {}) as CheckoutSession;
  if (event.livemode === true || session.livemode === true) throw liveRefused();
  if (event.type !== 'checkout.session.completed' || session.payment_status !== 'paid')
    return 'ignored';
  if (!event.id || !session.id) throw new HttpError(400, 'The event has no id or session id');
  if (!key) throw new HttpError(503, 'STRIPE_SECRET_KEY is not set');

  const priceIds = await linePriceIds(session.id, key);
  const rows =
    priceIds.length === 0
      ? []
      : await db
          .select({ id: playbookItem.id, projectId: playbookItem.projectId })
          .from(playbookItem)
          .where(and(inArray(playbookItem.stripePriceId, priceIds), eq(playbookItem.active, true)));
  if (rows.length === 0)
    throw new HttpError(409, 'No catalogue item has these Stripe prices', 'NO_CATALOGUE_ITEM');
  const projectIds = [...new Set(rows.map((r) => r.projectId))];
  if (projectIds.length > 1)
    throw new HttpError(
      409,
      'The Stripe prices are on items in several projects',
      'ITEMS_IN_SEVERAL_PROJECTS',
    );
  const project = (await getProjectById(projectIds[0]!))!;
  const items = await selectItems(
    project.id,
    rows.map((r) => r.id),
  );

  const email = session.customer_details?.email?.trim().toLowerCase();
  if (!email) throw new HttpError(400, 'The session has no customer email');
  const name = session.customer_details?.name?.trim() ?? '';
  const orderId = await createOrder(
    project,
    {
      source: 'stripe',
      stripeEventId: event.id,
      stripeSessionId: session.id,
      customerEmail: email,
      customerName: name,
      company: session.metadata?.client_business?.trim() || name || email,
      amountPence: session.amount_total ?? null,
      currency: session.currency ?? 'gbp',
      reference: '',
    },
    items,
    null,
  );
  return orderId == null ? 'duplicate' : 'order';
}
