import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { act } from 'react';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { JSDOM } from 'jsdom';
import type { OnboardingForm } from '@/lib/api/endpoints/onboarding';
import clientOnboard from '../../../../messages/en/clientOnboard.json';

// The form is not sent while a required question is empty or a web address does not
// read as one; once they are answered, one POST goes to the onboarding route.
const replacedGlobals = [
  'window',
  'document',
  'navigator',
  'Node',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLTextAreaElement',
  'HTMLFormElement',
  'SVGElement',
  'Event',
  'MouseEvent',
  'MutationObserver',
  'getComputedStyle',
  'fetch',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

const FORM: OnboardingForm = {
  orderNumber: 'ORD-0007',
  company: 'Oakwell',
  customerName: 'Olive',
  items: [
    {
      itemId: 3,
      title: 'Profile website build',
      questions: [
        { id: 'domain', label: 'Your domain', kind: 'url', required: true },
        { id: 'notes', label: 'Notes', kind: 'long_text', required: false },
      ],
    },
  ],
  files: [],
  submitted: false,
  expiresAt: '2027-01-01T00:00:00.000Z',
  orderUrl: 'https://plan.example/order/abc',
};

let dom: JSDOM;
let root: Root;
let client: QueryClient;
let originals: Map<string, PropertyDescriptor | undefined>;
let posts: Array<{ url: string; body: unknown }>;

async function render() {
  const { default: ClientOnboardForm } = await import('./ClientOnboardForm');
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <NextIntlClientProvider locale="en" messages={{ clientOnboard }} timeZone="UTC">
          <ClientOnboardForm token="tok" form={FORM} />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    ),
  );
}

function type(id: string, value: string) {
  const input = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

async function send() {
  const button = [...document.querySelectorAll('button')].find(
    (b) => b.textContent === clientOnboard.send,
  )!;
  await act(async () => button.click());
}

beforeEach(async () => {
  originals = new Map(
    replacedGlobals.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
  );
  dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: 'https://example.test/onboard/tok',
    pretendToBeVisual: true,
  });
  for (const name of replacedGlobals) {
    if (name in dom.window) {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        value: dom.window[name as keyof typeof dom.window],
      });
    }
  }
  posts = [];
  Object.defineProperties(globalThis, {
    getComputedStyle: { configurable: true, value: dom.window.getComputedStyle.bind(dom.window) },
    fetch: {
      configurable: true,
      value: async (url: string, init?: RequestInit) => {
        posts.push({ url, body: JSON.parse(String(init?.body ?? 'null')) });
        return Response.json({ onboardedAt: '2026-12-04T10:00:00.000Z', orderUrl: FORM.orderUrl });
      },
    },
    IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true },
  });
  Object.defineProperty(window, '__ITSAPLAN_ENV__', {
    value: { apiUrl: 'https://example.test', privacyUrl: '', termsUrl: '' },
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { createRoot } = await import('react-dom/client');
  root = createRoot(document.querySelector('#root')!);
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  dom.window.close();
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

describe('ClientOnboardForm', () => {
  it('holds the answers back until the required ones read', async () => {
    await render();

    await send();
    assert.equal(posts.length, 0);
    assert.ok(document.body.textContent?.includes(clientOnboard.missing));
    assert.ok(document.body.textContent?.includes(clientOnboard.fixAnswers));

    await act(async () => type('q-3-domain', 'oakwell.example'));
    await send();
    assert.equal(posts.length, 0);
    assert.ok(document.body.textContent?.includes(clientOnboard.badUrl));

    await act(async () => type('q-3-domain', 'https://oakwell.example'));
    await send();
    assert.equal(posts.length, 1);
    assert.ok(posts[0].url.endsWith('/onboarding/tok'));
    assert.deepEqual(posts[0].body, {
      answers: [{ itemId: 3, questionId: 'domain', value: 'https://oakwell.example' }],
    });
  });
});
