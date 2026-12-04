import {
  db,
  factoryOrder,
  factoryOrderItem,
  issue,
  issueAttachment,
  playbookItem,
  projectColumn,
  type OnboardingAnswer,
  type OnboardingQuestion,
} from '@repo/db';
import { trustedOrigins } from '@repo/auth';
import { and, asc, eq, gt, inArray, isNull, like } from 'drizzle-orm';
import { HttpError, iso } from '#shared/lib';
import { createComment } from '#modules/issues/activity';
import { updateIssue } from '#modules/issues/service';
import { createAttachment } from '#modules/attachments/service';
import {
  assertAttachmentUploadAllowed,
  attachmentObjectKey,
  deleteAttachmentObject,
  safeAttachmentFilename,
  storeAttachmentObject,
} from '#modules/attachments/storage';

export const MAX_ONBOARDING_FILES = 10;
const SESSION_WINDOW_MS = 24 * 60 * 60 * 1000;
// A client's upload is stored under this filename prefix, so the onboarding page lists
// only what the client added, never what the team attached to the ticket.
const CLIENT_FILE_PREFIX = 'client-';
// The random UUID attachmentObjectKey puts before the filename, as a LIKE pattern.
const UUID_PATTERN = '________-____-____-____-____________';

type OrderRow = typeof factoryOrder.$inferSelect;

const orderNumber = (id: number) => `ORD-${String(id).padStart(4, '0')}`;
const orderUrl = (order: OrderRow) => `${trustedOrigins[0]}/order/${order.orderToken}`;

// A client-written value as inert markdown: no formatting, links, images or mentions.
// The rules of `inert` in packages/time-agent/src/session.ts.
export function plain(value: string): string {
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_[\]()!<>|#~:]/g, '\\$&')
    .replace(/www\./gi, (m) => `${m.slice(0, 3)}\\.`)
    .replace(/@/g, '@​');
}

async function findOrder(token: string): Promise<OrderRow> {
  const [order] = await db
    .select()
    .from(factoryOrder)
    .where(eq(factoryOrder.onboardingToken, token));
  if (!order) throw new HttpError(404, 'This link is not valid');
  if (order.onboardingExpiresAt.getTime() <= Date.now()) {
    throw new HttpError(410, 'This link has expired');
  }
  return order;
}

function assertNotSubmitted(order: OrderRow): void {
  if (order.onboardedAt) throw new HttpError(409, 'The answers have already been sent');
}

// The order's packets in order, each with the playbook item it came from.
async function packetsOf(orderId: number) {
  return db
    .select({
      issueId: factoryOrderItem.issueId,
      projectId: issue.projectId,
      columnId: issue.columnId,
      itemId: playbookItem.id,
      title: playbookItem.title,
      questions: playbookItem.onboardingQuestions,
    })
    .from(factoryOrderItem)
    .innerJoin(issue, eq(issue.id, factoryOrderItem.issueId))
    .leftJoin(playbookItem, eq(playbookItem.id, factoryOrderItem.playbookItemId))
    .where(eq(factoryOrderItem.orderId, orderId))
    .orderBy(asc(factoryOrderItem.position));
}

async function firstPacket(orderId: number): Promise<{ issueId: number; projectId: number }> {
  const [first] = await packetsOf(orderId);
  if (!first) throw new HttpError(404, 'This order has no work packets');
  return first;
}

async function clientFiles(issueId: number) {
  const rows = await db
    .select({ filename: issueAttachment.filename, bytes: issueAttachment.sizeBytes })
    .from(issueAttachment)
    .where(
      and(
        eq(issueAttachment.issueId, issueId),
        like(issueAttachment.s3Key, `%/${issueId}/${UUID_PATTERN}-${CLIENT_FILE_PREFIX}%`),
      ),
    )
    .orderBy(asc(issueAttachment.createdAt));
  return rows.map((r) => ({ filename: r.filename, bytes: Number(r.bytes) }));
}

export async function getOnboardingForm(token: string) {
  const order = await findOrder(token);
  const packets = await packetsOf(order.id);
  return {
    orderNumber: orderNumber(order.id),
    company: order.company,
    customerName: order.customerName,
    items: packets
      .filter((p) => p.itemId != null)
      .map((p) => ({ itemId: p.itemId!, title: p.title!, questions: p.questions ?? [] })),
    files: packets[0] ? await clientFiles(packets[0].issueId) : [],
    submitted: order.onboardedAt != null,
    expiresAt: iso(order.onboardingExpiresAt),
    orderUrl: orderUrl(order),
  };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function checkValue(q: OnboardingQuestion, value: string): void {
  if (q.kind === 'url') {
    let ok = false;
    try {
      ok = ['http:', 'https:'].includes(new URL(value).protocol);
    } catch {
      ok = false;
    }
    if (!ok) throw new HttpError(400, `"${q.label}" must be a web address starting with http`);
  }
  if (q.kind === 'email' && !EMAIL.test(value)) {
    throw new HttpError(400, `"${q.label}" must be an email address`);
  }
  if (q.kind === 'choice' && !(q.options ?? []).includes(value)) {
    throw new HttpError(400, `"${q.label}" must be one of its options`);
  }
}

// The answers checked against the order's questions, with each label copied in.
function readAnswers(
  items: Array<{ itemId: number; questions: OnboardingQuestion[] }>,
  given: Array<{ itemId: number; questionId: string; value: string }>,
): OnboardingAnswer[] {
  const values = new Map<string, string>();
  for (const a of given) {
    const item = items.find((i) => i.itemId === a.itemId);
    if (!item?.questions.some((q) => q.id === a.questionId)) {
      throw new HttpError(400, `Unknown question ${a.itemId}/${a.questionId}`);
    }
    values.set(`${a.itemId}:${a.questionId}`, a.value.trim());
  }
  const answers: OnboardingAnswer[] = [];
  for (const item of items) {
    for (const q of item.questions) {
      const value = values.get(`${item.itemId}:${q.id}`) ?? '';
      if (!value) {
        if (q.required) throw new HttpError(400, `"${q.label}" is required`);
        continue;
      }
      checkValue(q, value);
      answers.push({ itemId: item.itemId, questionId: q.id, label: q.label, value });
    }
  }
  return answers;
}

function answersComment(
  number: string,
  answers: OnboardingAnswer[],
  note: string,
  files: string[],
): string {
  const lines = [`**Onboarding answers for ${number}**`];
  for (const a of answers) lines.push('', `**${plain(a.label)}**`, plain(a.value));
  if (note) lines.push('', '**Anything else**', plain(note));
  if (files.length) lines.push('', '**Files**', ...files.map((f) => `- ${plain(f)}`));
  return lines.join('\n');
}

async function firstColumn(projectId: number, stateType: string): Promise<number | null> {
  const [column] = await db
    .select({ id: projectColumn.id })
    .from(projectColumn)
    .where(and(eq(projectColumn.projectId, projectId), eq(projectColumn.stateType, stateType)))
    .orderBy(asc(projectColumn.position))
    .limit(1);
  return column?.id ?? null;
}

export async function submitOnboarding(
  token: string,
  body: { answers: Array<{ itemId: number; questionId: string; value: string }>; note?: string },
): Promise<{ onboardedAt: string; orderUrl: string }> {
  const order = await findOrder(token);
  assertNotSubmitted(order);
  const packets = await packetsOf(order.id);
  const items = packets
    .filter((p) => p.itemId != null)
    .map((p) => ({ itemId: p.itemId!, questions: p.questions ?? [] }));
  const answers = readAnswers(items, body.answers);

  // Only the first submit claims the order; a second one sent at the same time gets 409.
  const [claimed] = await db
    .update(factoryOrder)
    .set({ answers, onboardedAt: new Date() })
    .where(and(eq(factoryOrder.id, order.id), isNull(factoryOrder.onboardedAt)))
    .returning({ onboardedAt: factoryOrder.onboardedAt });
  if (!claimed?.onboardedAt) throw new HttpError(409, 'The answers have already been sent');

  const first = packets[0];
  if (first) {
    const files = (await clientFiles(first.issueId)).map((f) => f.filename);
    await createComment({
      issueId: first.issueId,
      body: answersComment(orderNumber(order.id), answers, body.note?.trim() ?? '', files),
      authorName: order.customerName || order.company,
    });
    await moveToReady(first.projectId, packets);
  }
  return { onboardedAt: iso(claimed.onboardedAt), orderUrl: orderUrl(order) };
}

async function moveToReady(
  projectId: number,
  packets: Array<{ issueId: number; columnId: number | null }>,
): Promise<void> {
  const ready = await firstColumn(projectId, 'unstarted');
  if (ready == null) return;
  const columnIds = packets.map((p) => p.columnId).filter((id): id is number => id != null);
  if (columnIds.length === 0) return;
  const backlog = new Set(
    (
      await db
        .select({ id: projectColumn.id })
        .from(projectColumn)
        .where(and(inArray(projectColumn.id, columnIds), eq(projectColumn.stateType, 'backlog')))
    ).map((c) => c.id),
  );
  for (const p of packets) {
    if (p.columnId != null && backlog.has(p.columnId)) {
      await updateIssue(p.issueId, { columnId: ready }, null);
    }
  }
}

export async function addOnboardingFile(
  token: string,
  file: File,
): Promise<{ filename: string; bytes: number }> {
  const order = await findOrder(token);
  assertNotSubmitted(order);
  if (file.size === 0) throw new HttpError(400, 'The file is empty');
  const { issueId, projectId } = await firstPacket(order.id);
  if ((await clientFiles(issueId)).length >= MAX_ONBOARDING_FILES) {
    throw new HttpError(409, `At most ${MAX_ONBOARDING_FILES} files can be added`);
  }

  const filename = safeAttachmentFilename(file.name);
  const contentType = file.type || 'application/octet-stream';
  await assertAttachmentUploadAllowed(projectId, file.size, contentType);
  const key = attachmentObjectKey(
    projectId,
    'attachments',
    issueId,
    `${CLIENT_FILE_PREFIX}${filename}`,
  );
  await storeAttachmentObject(key, Buffer.from(await file.arrayBuffer()), contentType);
  try {
    await createAttachment({
      projectId,
      issueId,
      s3Key: key,
      filename,
      contentType,
      sizeBytes: file.size,
    });
  } catch (error) {
    await deleteAttachmentObject(key);
    throw error;
  }
  return { filename, bytes: file.size };
}

// The onboarding token of a Stripe checkout, for the success page the buyer lands on.
// Only while the order is under a day old, so an old session id opens nothing.
export async function onboardingTokenForSession(sessionId: string): Promise<{ token: string }> {
  const [order] = await db
    .select({ token: factoryOrder.onboardingToken })
    .from(factoryOrder)
    .where(
      and(
        eq(factoryOrder.stripeSessionId, sessionId),
        gt(factoryOrder.createdAt, new Date(Date.now() - SESSION_WINDOW_MS)),
      ),
    );
  if (!order) throw new HttpError(404, 'No order for this checkout yet');
  return order;
}
