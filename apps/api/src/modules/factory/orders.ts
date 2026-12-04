import { randomBytes } from 'node:crypto';
import {
  cycle,
  db,
  factoryOrder,
  factoryOrderItem,
  initiative,
  issue,
  playbookItem,
  projectColumn,
} from '@repo/db';
import { and, asc, eq, gte, isNull, lte, sql } from 'drizzle-orm';
import { HttpError } from '#shared/lib';
import type { ProjectRow } from '#modules/projects/service';
import { createInitiative } from '#modules/initiatives/service';
import { createIssue, deleteIssue } from '#modules/issues/service';
import { createChecklist, createChecklistItems } from '#modules/issues/checklists';
import { getAssignmentEligibility } from '#modules/members/service';
import { createPlaybookItem, type PlaybookItemRow } from '#modules/playbook/service';

const ONBOARDING_DAYS = 30;
const RECURRING = new Set(['monthly', 'quarterly']);

export interface OrderInput {
  source: 'stripe' | 'manual';
  stripeEventId?: string;
  stripeSessionId?: string;
  customerEmail: string;
  customerName: string;
  company: string;
  amountPence: number | null;
  currency: string;
  reference: string;
  initiativeId?: number;
}

export const newToken = () => randomBytes(32).toString('base64url');

// The client's initiative: the one named, else the one with this email, else a new one
// owned by the owner of the initiative the first item comes from.
async function clientInitiative(
  projectId: number,
  order: OrderInput,
  items: PlaybookItemRow[],
  actorUserId: string | null,
): Promise<{ id: number; ownerUserId: string | null }> {
  const columns = { id: initiative.id, ownerUserId: initiative.ownerUserId };
  if (order.initiativeId != null) {
    const [named] = await db
      .select(columns)
      .from(initiative)
      .where(and(eq(initiative.id, order.initiativeId), eq(initiative.projectId, projectId)));
    if (!named) throw new HttpError(400, 'Initiative must belong to this project');
    return named;
  }
  const byEmail = () =>
    db
      .select(columns)
      .from(initiative)
      .where(
        and(eq(initiative.projectId, projectId), eq(initiative.clientEmail, order.customerEmail)),
      );
  const [found] = await byEmail();
  if (found) return found;

  const [catalogue] = await db
    .select({ ownerUserId: initiative.ownerUserId })
    .from(initiative)
    .where(eq(initiative.id, items[0]!.initiativeId));
  const monthly = items.filter((i) => i.cadence === 'monthly');
  const created = await createInitiative(
    projectId,
    {
      title: order.company,
      status: 'active',
      revenueClass: 'new',
      ownerUserId: catalogue?.ownerUserId ?? null,
      ...(monthly.length > 0
        ? {
            billingModel: 'retainer',
            monthlyFeePence: monthly.reduce((sum, i) => sum + i.pricePence, 0),
          }
        : { billingModel: 'day_rate' }),
    },
    actorUserId,
  );
  try {
    await db
      .update(initiative)
      .set({ clientEmail: order.customerEmail, clientCompany: order.company })
      .where(eq(initiative.id, created.id));
  } catch (err) {
    // A second delivery for the same new client made its initiative first.
    await db.delete(initiative).where(eq(initiative.id, created.id));
    const [winner] = await byEmail();
    if (!winner) throw err;
    return winner;
  }
  return { id: created.id, ownerUserId: created.ownerUserId };
}

// The client's own copy of each recurring item, made once per title, so the cycle
// page's "Repeatable work" offers next month's packet. Keyed by catalogue item id.
async function copyRecurring(
  projectId: number,
  clientId: number,
  items: PlaybookItemRow[],
): Promise<Map<number, number>> {
  const copies = new Map<number, number>();
  const recurring = items.filter((i) => RECURRING.has(i.cadence));
  if (recurring.length === 0) return copies;
  const existing = await db
    .select({ id: playbookItem.id, title: playbookItem.title })
    .from(playbookItem)
    .where(eq(playbookItem.initiativeId, clientId));
  for (const item of recurring) {
    const own = existing.find((e) => e.title === item.title);
    if (own) {
      copies.set(item.id, own.id);
      continue;
    }
    const owner =
      item.ownerUserId &&
      (await getAssignmentEligibility(projectId, item.ownerUserId)) === 'assignable'
        ? item.ownerUserId
        : null;
    const copy = await createPlaybookItem(projectId, {
      initiativeId: clientId,
      title: item.title,
      description: item.description,
      pricePence: item.pricePence,
      billing: item.billing,
      estimateMinutes: item.estimateMinutes,
      measure: item.measure,
      cadence: item.cadence,
      quarterMonth: item.quarterMonth,
      typeId: item.typeId,
      labelIds: item.labelIds,
      ownerUserId: owner,
      checklist: item.checklist,
      onboardingQuestions: item.onboardingQuestions,
    });
    existing.push({ id: copy.id, title: copy.title });
    copies.set(item.id, copy.id);
  }
  return copies;
}

async function firstColumns(projectId: number) {
  const columns = await db
    .select({ id: projectColumn.id, stateType: projectColumn.stateType })
    .from(projectColumn)
    .where(eq(projectColumn.projectId, projectId))
    .orderBy(asc(projectColumn.position));
  const backlog = columns.find((c) => c.stateType === 'backlog')?.id;
  const unstarted = columns.find((c) => c.stateType === 'unstarted')?.id;
  if (backlog == null && unstarted == null)
    throw new HttpError(409, 'The project has no backlog or unstarted column');
  return { backlog: (backlog ?? unstarted)!, unstarted: (unstarted ?? backlog)! };
}

async function activeCycleId(projectId: number): Promise<number | null> {
  const today = sql`(now() at time zone 'utc')::date`;
  const [row] = await db
    .select({ id: cycle.id })
    .from(cycle)
    .where(
      and(
        eq(cycle.projectId, projectId),
        lte(cycle.startDate, today),
        gte(cycle.endDate, today),
        isNull(cycle.completedAt),
      ),
    )
    .orderBy(asc(cycle.startDate))
    .limit(1);
  return row?.id ?? null;
}

// Files an order: its client initiative, the order row, one work packet ticket per item.
// Returns null when a Stripe event was already filed. Anything that fails after the order
// row exists deletes the tickets made so far and the row, so a retry starts clean.
export async function createOrder(
  project: ProjectRow,
  order: OrderInput,
  items: PlaybookItemRow[],
  actorUserId: string | null,
): Promise<number | null> {
  const sorted = [...items].sort((a, b) => a.position - b.position || a.id - b.id);
  const client = await clientInitiative(project.id, order, sorted, actorUserId);
  const [row] = await db
    .insert(factoryOrder)
    .values({
      projectId: project.id,
      initiativeId: client.id,
      source: order.source,
      stripeEventId: order.stripeEventId ?? null,
      stripeSessionId: order.stripeSessionId ?? null,
      customerEmail: order.customerEmail,
      customerName: order.customerName,
      company: order.company,
      amountPence: order.amountPence,
      currency: order.currency,
      reference: order.reference,
      onboardingToken: newToken(),
      onboardingExpiresAt: new Date(Date.now() + ONBOARDING_DAYS * 86_400_000),
      orderToken: newToken(),
      createdBy: actorUserId,
    })
    .onConflictDoNothing()
    .returning({ id: factoryOrder.id });
  if (!row) return null;

  const made: number[] = [];
  try {
    const copies = await copyRecurring(project.id, client.id, sorted);
    const columns = await firstColumns(project.id);
    const cycleId = await activeCycleId(project.id);
    for (const item of sorted) {
      const created = await createIssue(
        project,
        {
          columnId: item.onboardingQuestions.length > 0 ? columns.backlog : columns.unstarted,
          cycleId,
          initiativeId: client.id,
          typeId: item.typeId,
          title: item.title,
          description: item.measure
            ? `${item.description}${item.description ? '\n\n' : ''}**Measure:** ${item.measure}`
            : item.description,
          estimateMinutes: item.estimateMinutes,
          valueOverridePence: item.billing === 'non_billable' ? 0 : item.pricePence,
          labelIds: item.labelIds,
          assigneeUserId: item.ownerUserId ?? client.ownerUserId ?? undefined,
        },
        actorUserId ?? { system: 'factory' },
        { skipUnavailableAssignee: true, skipWipLimit: true },
      );
      made.push(created.id);
      await db
        .update(issue)
        .set({ playbookItemId: copies.get(item.id) ?? item.id })
        .where(eq(issue.id, created.id));
      if (item.checklist.length > 0) {
        const list = await createChecklist(created.id, 'Packet', actorUserId);
        await createChecklistItems(
          list.id,
          item.checklist.map((content) => ({ content })),
          actorUserId,
        );
      }
    }
    await db.insert(factoryOrderItem).values(
      sorted.map((item, position) => ({
        orderId: row.id,
        issueId: made[position]!,
        playbookItemId: item.id,
        position,
      })),
    );
    if (sorted.every((i) => i.onboardingQuestions.length === 0))
      await db
        .update(factoryOrder)
        .set({ onboardedAt: new Date() })
        .where(eq(factoryOrder.id, row.id));
  } catch (err) {
    for (const id of made)
      await deleteIssue(id, actorUserId).catch((cleanup) =>
        console.error('[factory] could not delete a packet of a failed order:', cleanup),
      );
    await db.delete(factoryOrder).where(eq(factoryOrder.id, row.id));
    throw err;
  }
  return row.id;
}
