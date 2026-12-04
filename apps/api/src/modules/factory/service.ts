import {
  db,
  factoryOrder,
  factoryOrderItem,
  factoryProof,
  getInstanceEmailConfig,
  initiative,
  issue,
  issueDocket,
  project,
  projectColumn,
  user,
  type DocketAttachment,
} from '@repo/db';
import { trustedOrigins } from '@repo/auth';
import { hasEmailProvider, sendEmail } from '@repo/mailer';
import { and, asc, count, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { HttpError, iso, pgErrorCode } from '#shared/lib';
import { createComment, userName } from '#modules/issues/activity';
import { getProjectById } from '#modules/projects/service';
import { selectItems } from '#modules/playbook/service';
import { createOrder } from './orders';

type OrderRow = typeof factoryOrder.$inferSelect;
type PacketState = 'waiting' | 'ready' | 'in_progress' | 'done';

export const orderNumber = (id: number) => `ORD-${String(id).padStart(4, '0')}`;

const webOrigin = () => trustedOrigins[0]!.replace(/\/+$/, '');

const longDate = (d: Date) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Europe/London',
  }).format(d);

// A packet's column, in the client's words. A cancelled packet reads as waiting.
function packetState(stateType: string): PacketState {
  if (stateType === 'unstarted') return 'ready';
  if (stateType === 'started') return 'in_progress';
  if (stateType === 'completed') return 'done';
  return 'waiting';
}

const hoursOf = (activeSeconds: number | null) => Math.round((activeSeconds ?? 0) / 360) / 10;

const imagesOf = (attachments: DocketAttachment[]) =>
  attachments.filter((a) => a.contentType.startsWith('image/'));

async function packetRows(orderIds: number[]) {
  if (orderIds.length === 0) return [];
  return db
    .select({
      orderId: factoryOrderItem.orderId,
      issueId: issue.id,
      key: project.key,
      seq: issue.sequenceNumber,
      title: issue.title,
      assigneeId: issue.assigneeUserId,
      assigneeName: user.name,
      stateType: projectColumn.stateType,
      playbookItemId: factoryOrderItem.playbookItemId,
    })
    .from(factoryOrderItem)
    .innerJoin(issue, eq(issue.id, factoryOrderItem.issueId))
    .innerJoin(project, eq(project.id, issue.projectId))
    .innerJoin(projectColumn, eq(projectColumn.id, issue.columnId))
    .leftJoin(user, eq(user.id, issue.assigneeUserId))
    .where(inArray(factoryOrderItem.orderId, orderIds))
    .orderBy(asc(factoryOrderItem.position));
}

async function toOrders(rows: OrderRow[]) {
  if (rows.length === 0) return [];
  const packets = await packetRows(rows.map((r) => r.id));
  const issueIds = packets.map((p) => p.issueId);
  const dockets =
    issueIds.length === 0
      ? []
      : await db
          .select({
            id: issueDocket.id,
            issueId: issueDocket.issueId,
            number: issueDocket.number,
            reviewStatus: issueDocket.reviewStatus,
            outcome: issueDocket.outcome,
            proofSentAt: factoryProof.sentAt,
          })
          .from(issueDocket)
          .leftJoin(factoryProof, eq(factoryProof.docketId, issueDocket.id))
          .where(and(inArray(issueDocket.issueId, issueIds), eq(issueDocket.status, 'attached')))
          .orderBy(asc(issueDocket.id));
  const initiatives = await db
    .select({ id: initiative.id, title: initiative.title })
    .from(initiative)
    .where(inArray(initiative.id, [...new Set(rows.map((r) => r.initiativeId))]));
  const [projectRow] = await db
    .select({ key: project.key })
    .from(project)
    .where(eq(project.id, rows[0]!.projectId));
  return rows.map((r) => ({
    id: r.id,
    number: orderNumber(r.id),
    projectKey: projectRow!.key,
    initiative: initiatives.find((i) => i.id === r.initiativeId)!,
    source: r.source as 'stripe' | 'manual',
    customerEmail: r.customerEmail,
    customerName: r.customerName,
    company: r.company,
    amountPence: r.amountPence,
    currency: r.currency,
    reference: r.reference,
    onboardingUrl: `${webOrigin()}/onboard/${r.onboardingToken}`,
    onboardingExpiresAt: iso(r.onboardingExpiresAt),
    onboardedAt: r.onboardedAt ? iso(r.onboardedAt) : null,
    orderUrl: `${webOrigin()}/order/${r.orderToken}`,
    answers: r.answers,
    packets: packets
      .filter((p) => p.orderId === r.id)
      .map((p) => ({
        issueId: p.issueId,
        identifier: `${p.key}-${p.seq}`,
        title: p.title,
        assignee: p.assigneeId ? { id: p.assigneeId, name: p.assigneeName ?? '' } : null,
        state: packetState(p.stateType),
        playbookItemId: p.playbookItemId,
        dockets: dockets
          .filter((d) => d.issueId === p.issueId)
          .map((d) => ({
            id: d.id,
            number: d.number,
            reviewStatus: d.reviewStatus as 'pending' | 'approved' | 'returned' | null,
            outcome: d.outcome as 'complete' | 'blocked' | null,
            proofSentAt: d.proofSentAt ? iso(d.proofSentAt) : null,
          })),
      })),
    createdAt: iso(r.createdAt),
  }));
}

export type OrderDto = Awaited<ReturnType<typeof toOrders>>[number];

export async function getOrder(orderId: number): Promise<OrderDto | null> {
  const rows = await db.select().from(factoryOrder).where(eq(factoryOrder.id, orderId));
  return (await toOrders(rows))[0] ?? null;
}

export async function orderProjectId(orderId: number): Promise<number | null> {
  const [row] = await db
    .select({ projectId: factoryOrder.projectId })
    .from(factoryOrder)
    .where(eq(factoryOrder.id, orderId));
  return row?.projectId ?? null;
}

export async function listOrders(
  projectId: number,
  window: { limit: number; offset: number },
): Promise<{ items: OrderDto[]; total: number }> {
  const rows = await db
    .select()
    .from(factoryOrder)
    .where(eq(factoryOrder.projectId, projectId))
    .orderBy(desc(factoryOrder.createdAt), desc(factoryOrder.id))
    .limit(window.limit)
    .offset(window.offset);
  const [{ total }] = await db
    .select({ total: count() })
    .from(factoryOrder)
    .where(eq(factoryOrder.projectId, projectId));
  return { items: await toOrders(rows), total };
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

export async function createManualOrder(
  projectId: number,
  input: NewOrderInput,
  actorUserId: string,
): Promise<OrderDto> {
  const ids = [...new Set(input.playbookItemIds)];
  const items = (await selectItems(projectId, ids)).filter((i) => i.active);
  if (items.length !== ids.length)
    throw new HttpError(400, 'Every playbook item must be an active item of this project');
  const orderId = await createOrder(
    (await getProjectById(projectId))!,
    {
      source: 'manual',
      customerEmail: input.customerEmail.trim().toLowerCase(),
      customerName: input.customerName?.trim() ?? '',
      company: input.company.trim(),
      amountPence: input.amountPence ?? null,
      currency: 'gbp',
      reference: input.reference?.trim() ?? '',
      initiativeId: input.initiativeId,
    },
    items,
    actorUserId,
  );
  return (await getOrder(orderId!))!;
}

async function emailConfig() {
  const config = await getInstanceEmailConfig();
  if (!config || !hasEmailProvider(config))
    throw new HttpError(503, 'No email provider is configured');
  return config;
}

const htmlOf = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '<br>');

// Sent only when a person clicks "Send onboarding link".
export async function sendOnboardingEmail(orderId: number): Promise<{ sent: true; to: string }> {
  const [order] = await db.select().from(factoryOrder).where(eq(factoryOrder.id, orderId));
  if (!order) throw new HttpError(404, 'Order not found');
  if (order.onboardedAt) throw new HttpError(409, 'The client has already answered');
  const config = await emailConfig();
  const titles = (
    await db
      .select({ title: issue.title })
      .from(factoryOrderItem)
      .innerJoin(issue, eq(issue.id, factoryOrderItem.issueId))
      .where(eq(factoryOrderItem.orderId, orderId))
      .orderBy(asc(factoryOrderItem.position))
  ).map((r) => r.title);
  const number = orderNumber(order.id);
  const text = [
    `Hello ${order.customerName || order.company},`,
    '',
    `Thank you for your order ${number}:`,
    ...titles.map((t) => `- ${t}`),
    '',
    'Before we start, please answer a few questions here:',
    `${webOrigin()}/onboard/${order.onboardingToken}`,
    '',
    `The link works until ${longDate(order.onboardingExpiresAt)}.`,
    '',
    'Reply to this email if anything is unclear.',
    '',
    'Cambray Design',
  ].join('\n');
  const result = await sendEmail(config, {
    to: order.customerEmail,
    subject: `Your order ${number}: a few questions before we start`,
    text,
    html: htmlOf(text),
  });
  if (!result.ok) throw new HttpError(502, 'The email could not be sent');
  return { sent: true, to: order.customerEmail };
}

export interface ProofTextInput {
  greeting: string;
  orderNumber: string;
  packetTitle: string;
  completedOn: Date;
  summary: string;
  hours: number | null;
  docketNumber: string;
  orderUrl: string;
  approverName: string;
}

// The plain-text proof email. With hours, "Time spent" follows what was done.
export function proofText(p: ProofTextInput): string {
  return [
    `Hello ${p.greeting},`,
    '',
    `Your order ${p.orderNumber} has moved on.`,
    '',
    `${p.packetTitle} was completed on ${longDate(p.completedOn)}.`,
    '',
    'What was done:',
    p.summary,
    ...(p.hours == null ? [] : ['', `Time spent: ${p.hours.toFixed(1)} hours`]),
    '',
    `Proof reference: ${p.docketNumber}`,
    `Follow your order: ${p.orderUrl}`,
    '',
    p.approverName,
    'Cambray Design',
  ].join('\n');
}

// The docket, its order and packet, when the docket may be sent as proof: stamped,
// approved, and on a packet of an order.
async function proofSource(docketId: number) {
  const [docket] = await db.select().from(issueDocket).where(eq(issueDocket.id, docketId));
  if (!docket) throw new HttpError(404, 'Docket not found');
  if (docket.status !== 'attached' || docket.reviewStatus !== 'approved')
    throw new HttpError(409, 'Only an approved docket can be sent as proof');
  const [link] = await db
    .select({ order: factoryOrder, title: issue.title })
    .from(factoryOrderItem)
    .innerJoin(factoryOrder, eq(factoryOrder.id, factoryOrderItem.orderId))
    .innerJoin(issue, eq(issue.id, factoryOrderItem.issueId))
    .where(eq(factoryOrderItem.issueId, docket.issueId));
  if (!link) throw new HttpError(409, 'This ticket is not part of an order');
  return { docket, order: link.order, packetTitle: link.title };
}

export async function getProofDraft(docketId: number, approverId: string) {
  const { docket, order, packetTitle } = await proofSource(docketId);
  const approverName = (await userName(approverId)) ?? '';
  // The person's own evidence line: the local summary carries hours and app names, which
  // the lead chooses to share separately.
  const summary = docket.evidence ?? docket.summary ?? '';
  const number = orderNumber(order.id);
  const [sent] = await db
    .select({ sentAt: factoryProof.sentAt })
    .from(factoryProof)
    .where(eq(factoryProof.docketId, docketId));
  return {
    orderId: order.id,
    to: order.customerEmail,
    subject: `${number}: ${packetTitle} is done`,
    text: proofText({
      greeting: order.customerName || order.company,
      orderNumber: number,
      packetTitle,
      completedOn: docket.reviewedAt ?? new Date(),
      summary,
      hours: null,
      docketNumber: docket.number ?? '',
      orderUrl: `${webOrigin()}/order/${order.orderToken}`,
      approverName,
    }),
    summary,
    hours: hoursOf(docket.activeSeconds),
    screenshots: imagesOf(docket.attachments).length,
    sentAt: sent ? iso(sent.sentAt) : null,
  };
}

export interface SendProofInput {
  subject: string;
  text: string;
  summary: string;
  includeHours: boolean;
  includeScreenshots: boolean;
}

// Emails the proof as the approver wrote it, on their click, then records it. A failed
// send stores nothing.
export async function sendProof(docketId: number, input: SendProofInput, approverId: string) {
  const { docket, order } = await proofSource(docketId);
  const [sent] = await db
    .select({ id: factoryProof.id })
    .from(factoryProof)
    .where(eq(factoryProof.docketId, docketId));
  if (sent) throw new HttpError(409, 'The proof of this docket was already sent');
  const config = await emailConfig();
  const result = await sendEmail(config, {
    to: order.customerEmail,
    subject: input.subject,
    text: input.text,
    html: htmlOf(input.text),
    idempotencyKey: `proof-${docketId}`,
  });
  if (!result.ok) throw new HttpError(502, 'The email could not be sent');
  let row: typeof factoryProof.$inferSelect;
  try {
    [row] = await db
      .insert(factoryProof)
      .values({
        docketId,
        orderId: order.id,
        toEmail: order.customerEmail,
        subject: input.subject,
        text: input.text,
        summary: input.summary,
        includeHours: input.includeHours,
        includeScreenshots: input.includeScreenshots,
        sentBy: approverId,
      })
      .returning();
  } catch (err) {
    if (pgErrorCode(err) === '23505')
      throw new HttpError(409, 'The proof of this docket was already sent');
    throw err;
  }
  await createComment({
    issueId: docket.issueId,
    actorUserId: approverId,
    body: `Proof sent to ${order.customerEmail} by ${(await userName(approverId)) ?? 'a lead'}`,
  });
  return {
    id: row!.id,
    docketId,
    orderId: order.id,
    to: row!.toEmail,
    sentAt: iso(row!.sentAt),
    includeHours: row!.includeHours,
    includeScreenshots: row!.includeScreenshots,
  };
}

// What the client sees on their order page: no people, emails, answers or amounts.
export async function getPublicOrder(token: string) {
  const [order] = await db.select().from(factoryOrder).where(eq(factoryOrder.orderToken, token));
  if (!order) throw new HttpError(404, 'Order not found');
  const packets = await packetRows([order.id]);
  const proofs = await db
    .select({
      issueId: issueDocket.issueId,
      number: issueDocket.number,
      activeSeconds: issueDocket.activeSeconds,
      attachments: issueDocket.attachments,
      sentAt: factoryProof.sentAt,
      summary: factoryProof.summary,
      includeHours: factoryProof.includeHours,
      includeScreenshots: factoryProof.includeScreenshots,
    })
    .from(factoryProof)
    .innerJoin(issueDocket, eq(issueDocket.id, factoryProof.docketId))
    .where(and(eq(factoryProof.orderId, order.id), isNotNull(issueDocket.number)))
    .orderBy(asc(factoryProof.sentAt));
  return {
    number: orderNumber(order.id),
    company: order.company,
    createdAt: iso(order.createdAt),
    onboarded: order.onboardedAt != null,
    packets: packets.map((p) => ({
      title: p.title,
      state: packetState(p.stateType),
      proofs: proofs
        .filter((proof) => proof.issueId === p.issueId)
        .map((proof) => ({
          docketNumber: proof.number!,
          sentAt: iso(proof.sentAt),
          summary: proof.summary,
          hours: proof.includeHours ? hoursOf(proof.activeSeconds) : null,
          screenshots: proof.includeScreenshots
            ? imagesOf(proof.attachments).map((a) => ({
                url: `/attachments/${a.publicId}/raw`,
                filename: a.filename,
              }))
            : [],
        })),
    })),
  };
}
