import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { act } from 'react';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { JSDOM } from 'jsdom';
import type { ProofDraft } from '@/lib/api/endpoints/factory';
import factory from '../../../../messages/en/factory.json';

// The proof dialog opens with both ticks off, and cannot send without a subject. Ticking
// "Include hours" adds the time line to the email text.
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
  'HTMLButtonElement',
  'KeyboardEvent',
  'PointerEvent',
  'FocusEvent',
  'CustomEvent',
  'NodeFilter',
  'DocumentFragment',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'SVGElement',
  'Event',
  'MouseEvent',
  'MutationObserver',
  'getComputedStyle',
  'fetch',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

const DRAFT: ProofDraft = {
  orderId: 7,
  to: 'olive@oakwell.example',
  subject: 'ORD-0007: Profile website build is done',
  text: 'Hello Olive,\n\nWhat was done:\nBuilt it.\n\nProof reference: D-CON-12-001\n',
  summary: 'Built it.',
  hours: 3.16,
  screenshots: 2,
  sentAt: null,
};

let dom: JSDOM;
let root: Root;
let client: QueryClient;
let originals: Map<string, PropertyDescriptor | undefined>;
let posts: unknown[];

async function render() {
  const { default: DocketPageProofDialog } = await import('./DocketPageProofDialog');
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <NextIntlClientProvider locale="en" messages={{ factory }} timeZone="UTC">
          <DocketPageProofDialog
            docketId={5}
            draft={DRAFT}
            onSent={() => {}}
            onAlreadySent={() => {}}
          />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    ),
  );
  const open = [...document.querySelectorAll('button')].find(
    (b) => b.textContent === factory.proof.button,
  )!;
  await act(async () => open.click());
}

const sendButton = () =>
  [...document.querySelectorAll('button')].find((b) =>
    b.textContent?.startsWith('Send to '),
  ) as HTMLButtonElement;

function typeInto(id: string, value: string) {
  const input = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

beforeEach(async () => {
  originals = new Map(
    replacedGlobals.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
  );
  dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: 'https://example.test/docket/5',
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
      value: async (_url: string, init?: RequestInit) => {
        posts.push(JSON.parse(String(init?.body ?? 'null')));
        return new Response('{}', { status: 503 });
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

describe('DocketPageProofDialog', () => {
  it('opens with both ticks off and needs a subject to send', async () => {
    await render();

    const ticks = [...document.querySelectorAll('[role="checkbox"]')];
    assert.equal(ticks.length, 2);
    for (const tick of ticks) assert.equal(tick.getAttribute('aria-checked'), 'false');
    assert.equal(sendButton().textContent, 'Send to olive@oakwell.example');
    assert.equal(sendButton().disabled, false);

    await act(async () => typeInto('proof-subject', '   '));
    assert.equal(sendButton().disabled, true);
    await act(async () => sendButton().click());
    assert.equal(posts.length, 0);
  });

  it('adds the hours line to the text when "Include hours" is ticked', async () => {
    await render();
    const text = () => (document.getElementById('proof-text') as HTMLTextAreaElement).value;
    assert.ok(!text().includes('Time spent'));

    await act(async () => (document.querySelector('[role="checkbox"]') as HTMLElement).click());
    assert.ok(text().includes('Time spent: 3.2 hours\n\nProof reference: D-CON-12-001'));

    await act(async () => (document.querySelector('[role="checkbox"]') as HTMLElement).click());
    assert.ok(!text().includes('Time spent'));
  });
});
