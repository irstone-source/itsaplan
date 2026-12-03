import { Elysia, t } from 'elysia';
import { authContext } from '#shared/auth-context';
import { requireUser } from '#shared/access';
import { guards, requiresPermission } from '#shared/guards';
import { noContent } from '#shared/http';
import { commonErrors, errors } from '#shared/responses';
import { mcpTool } from '#mcp/generate';
import {
  AgentTicketResponse,
  ConfirmDayResponse,
  DayTotalsResponse,
  OpenTicketsResponse,
  DeviceResponse,
  MyDayResponse,
  MyStatusResponse,
  SplitResponse,
  TeamTimeResponse,
  TimeBlockResponse,
  TimeRuleResponse,
  UploadResponse,
  agentTicketBody,
  allocateBody,
  blockParams,
  captureBody,
  confirmDayBody,
  createRuleBody,
  dayQuery,
  dayTotalsBody,
  heartbeatBody,
  projectRuleParams,
  ruleParams,
  splitBody,
  teamTimeQuery,
  uploadBlocksBody,
} from './model';
import {
  allocate,
  captureTask,
  confirmDay,
  createRule,
  createSweepTicket,
  deleteRule,
  getMyDay,
  getMyStatus,
  getTeamTime,
  heartbeat,
  listOpenTickets,
  listRules,
  promoteRule,
  recordDayTotals,
  splitBlock,
  uploadBlocks,
} from './service';
import { londonDate } from './london';

const yesterday = () => londonDate(new Date(Date.now() - 86_400_000));

// Time capture: the agent's uploads, the person's review of their own blocks, and
// the team view for project owners. A block or rule is its person's alone, so the
// /me routes check nothing beyond the session.
export const timecapRoutes = new Elysia({ name: 'timecap', detail: { tags: ['Time capture'] } })
  .use(authContext)
  .post('/time/agent/heartbeat', ({ user, body }) => heartbeat(requireUser(user).id, body), {
    body: heartbeatBody,
    response: { 200: DeviceResponse, ...errors(400, 401) },
    detail: { summary: 'Report a device of the time capture agent' },
  })
  .post(
    '/time/agent/blocks',
    ({ user, body }) => uploadBlocks(requireUser(user), body.device, body.blocks),
    {
      body: uploadBlocksBody,
      response: { 200: UploadResponse, ...errors(400, 401) },
      detail: {
        summary: 'Upload activity blocks',
        description:
          'Upserts by sourceKey. A confirmed or ignored block is never changed; a pending ' +
          'one takes the new facts and a fresh suggestion. A block with issueId is stored ' +
          'confirmed to that issue and logged on it; it is skipped when the caller cannot ' +
          'edit the issue, and stored pending when its week has closed.',
      },
    },
  )
  .post(
    '/time/agent/tickets',
    async ({ user, body, request, set }) => {
      const created = await createSweepTicket(requireUser(user), body, request);
      set.status = 201;
      return created;
    },
    {
      body: agentTicketBody,
      response: { 201: AgentTicketResponse, ...commonErrors, ...errors(409) },
      detail: {
        summary: 'Create an issue for new work found in a sweep',
        description:
          "Creates the issue in the project's first unstarted column, assigned to the caller " +
          'and labelled "Scope change" (the label is made when the project has none). ' +
          'An @ in the title mentions no one.',
        ...requiresPermission(['work_items', 'create']),
        ...mcpTool('create_scope_change_issue'),
      },
    },
  )
  .post('/time/agent/day-totals', ({ user, body }) => recordDayTotals(requireUser(user).id, body), {
    body: dayTotalsBody,
    response: { 200: DayTotalsResponse, ...errors(400, 401) },
    detail: {
      summary: "Record a sweep's internal and unclear seconds per day",
      description:
        'One row per London day of the sweep; a day the same sweepId already recorded is ' +
        'skipped. A date is today or up to 8 days back; each value is 0 to 86400.',
      ...mcpTool('record_time_day_totals'),
    },
  })
  .get('/me/time/open-tickets', ({ user }) => listOpenTickets(requireUser(user).id), {
    response: { 200: OpenTicketsResponse, ...errors(401) },
    detail: {
      summary: "List the viewer's open issues",
      description:
        'Issues assigned to the viewer in an unstarted or started column, across the ' +
        'projects they can reach, at most 200.',
      ...mcpTool('list_my_open_issues'),
    },
  })
  .get('/me/time', ({ user, query }) => getMyDay(requireUser(user), query.date ?? yesterday()), {
    query: dayQuery,
    response: { 200: MyDayResponse, ...errors(400, 401) },
    detail: {
      summary: "Get the viewer's captured time for a day",
      description:
        "The day's blocks (Europe/London), each with its suggested issue or client and " +
        'its allocation, the totals, and the devices the agent reports from. Defaults to yesterday.',
      ...mcpTool('get_my_time'),
    },
  })
  .get('/me/time/status', ({ user }) => getMyStatus(requireUser(user).id), {
    response: { 200: MyStatusResponse, ...errors(401) },
    detail: {
      summary: 'Whether a device of the viewer was seen in the last 24 hours',
      description: 'Also when the newest block arrived.',
    },
  })
  .post(
    '/me/time/blocks/:blockId',
    ({ user, params, body }) => allocate(requireUser(user), params.blockId, body),
    {
      params: blockParams,
      body: allocateBody,
      response: { 200: TimeBlockResponse, ...commonErrors },
      detail: {
        summary: 'Confirm, ignore or reset a block',
        description:
          'confirm takes the issue and initiative given, else the suggestion, and logs the ' +
          'time on the issue. remember also makes a personal rule from the block. A block ' +
          'of a past week is locked (403).',
        ...mcpTool('allocate_time_block'),
      },
    },
  )
  .post(
    '/me/time/blocks/:blockId/split',
    ({ user, params, body }) => splitBlock(requireUser(user), params.blockId, body.at),
    {
      params: blockParams,
      body: splitBody,
      response: { 200: SplitResponse, ...commonErrors },
      detail: {
        summary: 'Split a block at a time inside it',
        ...mcpTool('split_time_block'),
      },
    },
  )
  .post(
    '/me/time/blocks/:blockId/capture',
    ({ user, params, body }) => captureTask(requireUser(user), params.blockId, body),
    {
      params: blockParams,
      body: captureBody,
      response: { 200: TimeBlockResponse, ...commonErrors, ...errors(409) },
      detail: {
        summary: 'Create an issue from a block',
        description:
          'Creates the issue in the project, assigned to the viewer, and confirms the block to it.',
        ...mcpTool('capture_task_from_time'),
      },
    },
  )
  .post(
    '/me/time/confirm-day',
    ({ user, body }) => confirmDay(requireUser(user), body.date, body.minConfidence),
    {
      body: confirmDayBody,
      response: { 200: ConfirmDayResponse, ...errors(400, 401) },
      detail: {
        summary: "Confirm a day's confident suggestions",
        description:
          'Confirms every pending block of the day suggested at minConfidence (85) or above.',
        ...mcpTool('confirm_my_day'),
      },
    },
  )
  .get('/me/time/rules', ({ user }) => listRules(requireUser(user).id), {
    response: { 200: t.Array(TimeRuleResponse), ...errors(401) },
    detail: {
      summary: "List the viewer's time rules",
      description: "The viewer's own rules and the team's, which are read-only here.",
      ...mcpTool('list_time_rules'),
    },
  })
  .post(
    '/me/time/rules',
    async ({ user, body, set }) => {
      set.status = 201;
      return createRule(requireUser(user), body);
    },
    {
      body: createRuleBody,
      response: { 201: TimeRuleResponse, ...errors(400, 401) },
      detail: {
        summary: 'Add a personal time rule',
        description:
          'A block whose field contains the pattern is suggested the issue or initiative, or ignored.',
        ...mcpTool('add_time_rule'),
      },
    },
  )
  .delete(
    '/me/time/rules/:ruleId',
    async ({ user, params }) => {
      await deleteRule(requireUser(user).id, params.ruleId);
      return noContent();
    },
    {
      params: ruleParams,
      response: { 204: t.Void(), ...errors(400, 401, 404) },
      detail: { summary: 'Delete a personal time rule' },
    },
  );

// The team's time capture, for the project's owners.
export const timecapTeamRoutes = new Elysia({
  name: 'timecap-team',
  detail: { tags: ['Time capture'] },
})
  .use(authContext)
  .use(guards)
  .get(
    '/projects/:projectKey/time/team',
    ({ project, user, query }) => getTeamTime(project.id, requireUser(user), query.weekStart),
    {
      query: teamTimeQuery,
      projectOwner: true,
      response: { 200: TeamTimeResponse, ...commonErrors },
      detail: {
        summary: "List the project members' time capture",
        description:
          'Each member, their devices, their confirmed seconds this week and the week of ' +
          'weekStart (a Monday, default this week): issue sessions, swept and new work in ' +
          'this project. Pending seconds and internal and unclear time are filled in on an ' +
          'internal project only. The instance owner sees every project and all of it.',
      },
    },
  )
  .post(
    '/projects/:projectKey/time/rules/:ruleId/promote',
    ({ project, user, params }) => promoteRule(project.id, requireUser(user).id, params.ruleId),
    {
      params: projectRuleParams,
      projectOwner: true,
      response: { 200: TimeRuleResponse, ...commonErrors },
      detail: {
        summary: 'Make one of your rules a team rule',
        description: "The rule's issue or initiative must belong to this project.",
      },
    },
  );
