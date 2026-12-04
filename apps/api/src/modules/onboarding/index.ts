import { Elysia } from 'elysia';
import { HttpError, errorAnswer } from '#shared/lib';
import { clientAddress, hitPublicLimit } from '#shared/public-rate-limit';
import { commonErrors, errors } from '#shared/responses';
import {
  OnboardingFileResponse,
  OnboardingFormResponse,
  OnboardingSessionResponse,
  SubmitOnboardingResponse,
  onboardingSessionParams,
  onboardingTokenParams,
  submitOnboardingBody,
  uploadOnboardingFileBody,
} from './model';
import {
  addOnboardingFile,
  getOnboardingForm,
  onboardingTokenForSession,
  submitOnboarding,
} from './service';

// The same bucket as the factory's public order page: 60 requests a minute from one
// address across both.
const PUBLIC_BUCKET = 'public';
const PER_ADDRESS = 60;
// Submits and uploads on one token in an hour.
const PER_TOKEN = 10;
const HOUR = 60 * 60 * 1000;

type Server = Parameters<typeof clientAddress>[1];

function limitAddress(request: Request, server: Server): void {
  hitPublicLimit(PUBLIC_BUCKET, clientAddress(request, server), PER_ADDRESS, 60_000);
}

function limitWrite(request: Request, server: Server, token: string): void {
  limitAddress(request, server);
  hitPublicLimit('onboarding-token', token, PER_TOKEN, HOUR);
}

// A client's onboarding page, reached by the order's token with no session. Mounted on
// the root app, outside the planner's session guard.
export const onboardingRoutes = new Elysia({
  name: 'onboarding',
  detail: { tags: ['Onboarding'] },
})
  // These routes sit before the planner on the root app, so its error handler does not
  // reach them: the same { error } body and headers are set here.
  .onError(({ code, error, set }) => {
    const answer = errorAnswer(code, error);
    if (answer.status === 500) console.error('[onboarding] unhandled error:', error);
    if (error instanceof HttpError && error.headers) Object.assign(set.headers, error.headers);
    set.status = answer.status;
    return answer.body;
  })
  .get(
    '/onboarding/:token',
    ({ params, request, server }) => {
      limitAddress(request, server);
      return getOnboardingForm(params.token);
    },
    {
      params: onboardingTokenParams,
      response: { 200: OnboardingFormResponse, ...errors(404, 410, 429) },
      detail: {
        summary: 'Read an onboarding form',
        description:
          "The questions of an order's packets and the files added so far. No email, amount " +
          'or assignee. Public, rate limited.',
        security: [],
      },
    },
  )
  .post(
    '/onboarding/:token',
    ({ params, body, request, server }) => {
      limitWrite(request, server, params.token);
      return submitOnboarding(params.token, body);
    },
    {
      params: onboardingTokenParams,
      body: submitOnboardingBody,
      response: { 200: SubmitOnboardingResponse, ...commonErrors, ...errors(409, 410, 429) },
      detail: {
        summary: 'Send onboarding answers',
        description:
          'Stores the answers on the order, posts them as one comment on its first ticket and ' +
          'moves the packets waiting in the backlog to the first unstarted column. Once only.',
        security: [],
      },
    },
  )
  .post(
    '/onboarding/:token/files',
    async ({ params, body, request, server, set }) => {
      limitWrite(request, server, params.token);
      const file = await addOnboardingFile(params.token, body.file);
      set.status = 201;
      return file;
    },
    {
      params: onboardingTokenParams,
      body: uploadOnboardingFileBody,
      response: {
        201: OnboardingFileResponse,
        ...commonErrors,
        ...errors(409, 410, 413, 429, 502),
      },
      detail: {
        summary: 'Add an onboarding file',
        description: 'Attaches a file to the first ticket of the order. 10 files at most.',
        security: [],
      },
    },
  )
  .get(
    '/onboarding/session/:sessionId',
    ({ params, request, server }) => {
      limitAddress(request, server);
      return onboardingTokenForSession(params.sessionId);
    },
    {
      params: onboardingSessionParams,
      response: { 200: OnboardingSessionResponse, ...errors(404, 429) },
      detail: {
        summary: 'Find the onboarding link of a checkout',
        description:
          'The onboarding token of the order made from a Stripe checkout session, while the ' +
          'order is under 24 hours old.',
        security: [],
      },
    },
  );
