import { afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Config } from '../config';
import { filesTouched, sessionsOf, summarise, timeByAppOrSite, type SummaryInput } from '../report';
import { startReview } from '../review';
import { buildDocket, docketMarkdown } from '../session';
import type { Session } from '../store';
import type { AwReader } from '../sync';
import type { AwEvent, Block } from '../transform';

const saved = process.env.PLAN_TIME_HOME;

beforeEach(async () => {
  process.env.PLAN_TIME_HOME = await mkdtemp(join(tmpdir(), 'plan-time-report-'));
});

afterAll(() => {
  if (saved === undefined) delete process.env.PLAN_TIME_HOME;
  else process.env.PLAN_TIME_HOME = saved;
});

const at = (clock: string, day = '2026-12-04') => Date.parse(`${day}T${clock}:00.000Z`);
const MIN = 60_000;
const SECRET = 'Payslip November.pdf';

let n = 0;
function block(app: string, minutes: number, domain: string | null = null): Block {
  const start = at('09:05') + n * 200 * MIN;
  n++;
  return {
    sourceKey: `key${n}`,
    source: 'activity',
    startedAt: new Date(start).toISOString(),
    endedAt: new Date(start + minutes * MIN).toISOString(),
    app,
    title: SECRET,
    domain,
  };
}

function day(): Block[] {
  return [
    block('Figma', 100),
    block('Google Chrome', 55, 'cambray.co'),
    block('Slack', 20),
    block('Mail', 5),
  ];
}

function input(overrides: Partial<SummaryInput> = {}): SummaryInput {
  return {
    identifier: 'CON-12',
    title: 'Profile website build',
    sessions: [
      { start: at('09:05'), end: at('11:00') },
      { start: at('12:25'), end: at('14:20') },
    ],
    activeMs: 190 * MIN,
    blocks: day(),
    shots: 6,
    outcome: 'complete',
    evidence: 'Live at https://oakwell.example.\nSecond line is left out.',
    ...overrides,
  };
}

describe('summarise', () => {
  it('follows the template', () => {
    expect(summarise(input())).toBe(
      'Worked on CON-12 Profile website build for 3h 10m across 2 sessions on 4 December 2026, ' +
        'between 09:05 and 14:20. Most of the time was in Figma (1h 40m), cambray.co (55m) and ' +
        'Slack (20m). 6 screenshots attached. Outcome: complete. Evidence: Live at ' +
        'https://oakwell.example.',
    );
  });

  it('names the blocker of a blocked docket and gives no evidence', () => {
    const text = summarise(input({ outcome: 'blocked', evidence: 'Waiting for the logo' }));
    expect(text).toEndWith('Outcome: blocked. Blocker: Waiting for the logo.');
    expect(text).not.toContain('Evidence:');
  });

  it('leaves out the screenshot sentence at 0, and "and" with one app', () => {
    const text = summarise(input({ shots: 0, blocks: [block('Figma', 100)], sessions: [] }));
    expect(text).not.toContain('screenshot');
    expect(text).toContain('Most of the time was in Figma (1h 40m).');
    expect(text).not.toContain(' and ');
    expect(summarise(input({ shots: 1 }))).toContain(' 1 screenshot attached.');
  });

  it('uses London time in summer', () => {
    const text = summarise(
      input({ sessions: [{ start: at('08:00', '2026-07-01'), end: at('09:30', '2026-07-01') }] }),
    );
    expect(text).toContain('for 3h 10m on 1 July 2026, between 09:00 and 10:30.');
  });

  it('uses only the ticked blocks', () => {
    const blocks = day().filter((b) => b.app !== 'Slack');
    const text = summarise(input({ blocks }));
    expect(text).not.toContain('Slack');
    expect(text).toContain('Figma (1h 40m), cambray.co (55m) and Mail (5m)');
  });

  it('never carries a window title', () => {
    expect(summarise(input())).not.toContain(SECRET);
    const session: Session = {
      id: 's',
      identifier: 'CON-12',
      issueId: 1,
      projectId: 1,
      title: 'Profile website build',
      agent: null,
      startedAt: new Date(at('09:05')).toISOString(),
      pauses: [],
    };
    const blocks = day();
    const md = docketMarkdown(
      {
        session,
        endedAt: new Date(at('14:20')).toISOString(),
        blocks,
        activeMs: 190 * MIN,
        idleMs: 0,
        files: ['brief.md'],
      },
      {
        who: 'Ian',
        device: 'mac',
        blocks,
        outcome: 'complete',
        evidence: 'Done',
        shots: [],
        summary: summarise(input()),
        files: [],
      },
    );
    expect(md).not.toContain(SECRET);
    expect(md).not.toContain('Payslip');
    expect(md).not.toContain('brief.md');
    const order = ['### Summary', '### Timeline', '### Sessions', '### Apps and sites'];
    const found = order.map((h) => md.indexOf(h));
    expect(found).toEqual([...found].sort((a, b) => a - b));
    expect(found.every((i) => i >= 0)).toBe(true);
    expect(md).toContain('Screenshots: 0');
    expect(md).not.toContain('### Files');
    const ticked = docketMarkdown(
      { session, endedAt: session.startedAt, blocks: [], activeMs: 0, idleMs: 0, files: [] },
      {
        who: 'Ian',
        device: 'mac',
        blocks: [],
        outcome: 'complete',
        evidence: 'Done',
        shots: [],
        summary: 'S',
        files: ['brief.md'],
      },
    );
    expect(ticked).toContain('### Files\n\n- brief.md\n\nScreenshots: 0');
  });
});

describe('report parts', () => {
  const event = (file: unknown): AwEvent => ({
    timestamp: new Date(at('10:00')).toISOString(),
    duration: 60,
    data: { file },
  });

  it('filesTouched gives unique base names, at most 50', () => {
    expect(
      filesTouched([
        event('/Users/x/clients/oakwell/brief.md'),
        event('C:\\work\\site\\index.html'),
        event('/Users/x/other/brief.md'),
        event(42),
        event(''),
      ]),
    ).toEqual(['brief.md', 'index.html']);
    expect(filesTouched(Array.from({ length: 80 }, (_, i) => event(`/a/f${i}.ts`)))).toHaveLength(
      50,
    );
    expect(filesTouched([])).toEqual([]);
  });

  it('sessionsOf leaves out the pauses', () => {
    const session = {
      startedAt: new Date(at('09:00')).toISOString(),
      pauses: [
        {
          from: new Date(at('10:00')).toISOString(),
          to: new Date(at('10:30')).toISOString(),
        },
      ],
    };
    expect(sessionsOf(session, new Date(at('11:00')))).toEqual([
      { start: at('09:00'), end: at('10:00') },
      { start: at('10:30'), end: at('11:00') },
    ]);
  });

  it('timeByAppOrSite totals by site, else app, longest first', () => {
    expect(timeByAppOrSite(day()).map((a) => a.name)).toEqual([
      'Figma',
      'cambray.co',
      'Slack',
      'Mail',
    ]);
  });
});

describe('files and the review page', () => {
  const config: Config = {
    url: 'https://plan.test',
    device: 'mac',
    cursor: {},
    private: { apps: [], domains: [], titles: ['payslip'] },
  };

  function aw(buckets: Array<{ id: string; type: string; events: AwEvent[] }>): AwReader {
    return {
      ok: async () => true,
      buckets: async () => buckets.map(({ id, type }) => ({ id, type })),
      events: async (id) => buckets.find((b) => b.id === id)?.events ?? [],
    };
  }

  const edit = (clock: string, file: string): AwEvent => ({
    timestamp: new Date(at(clock)).toISOString(),
    duration: 60,
    data: { file },
  });

  const session: Session = {
    id: 's',
    identifier: 'CON-12',
    issueId: 1,
    projectId: 1,
    title: 'Profile website build',
    agent: null,
    startedAt: new Date(at('09:00')).toISOString(),
    pauses: [
      { from: new Date(at('10:00')).toISOString(), to: new Date(at('10:30')).toISOString() },
    ],
  };

  it('reads files from editor buckets inside the active time, private names left out', async () => {
    const docket = await buildDocket(
      aw([
        {
          id: 'aw-watcher-vscode_mac',
          type: 'app.editor.activity',
          events: [
            edit('09:10', '/Users/x/oakwell/brief.md'),
            edit('10:10', '/Users/x/oakwell/paused.md'),
            edit('10:40', '/Users/x/me/Payslip Nov.md'),
            edit('10:45', '/Users/x/oakwell/site.css'),
          ],
        },
      ]),
      config,
      session,
      new Date(at('11:00')),
    );
    expect(docket.files).toEqual(['brief.md', 'site.css']);
    const none = await buildDocket(aw([]), config, session, new Date(at('11:00')));
    expect(none.files).toEqual([]);
  });

  it('lists files unticked and previews the summary from the ticked items', async () => {
    const blocks = day();
    const review = await startReview({
      heading: 'Docket',
      blocks,
      shots: [],
      docket: { identifier: 'CON-12', filename: 'd.md', baseBytes: 10, files: ['brief.md'] },
      summarise: (choice) =>
        summarise(
          input({
            blocks: blocks.filter((b) => choice.blocks.includes(b.sourceKey)),
            shots: choice.shots.length,
            outcome: choice.outcome,
            evidence: choice.evidence,
          }),
        ),
      timeoutMs: 5000,
    });
    const html = await (await fetch(review.url)).text();
    expect(html).toContain('<input type="checkbox" class="file" value="brief.md"> brief.md');
    expect(html).toContain('Tick a file name to include it in the docket.');
    expect(html).toContain('Window titles are not used.');
    expect(() => new Function(html.split('<script>')[1]!.split('</script>')[0]!)).not.toThrow();
    const base = `http://127.0.0.1:${review.port}`;
    const preview = await fetch(`${base}/preview?token=${review.token}`, {
      method: 'POST',
      body: JSON.stringify({ blocks: ['key-none', blocks[0]!.sourceKey], evidence: 'Shipped' }),
    });
    const { text } = (await preview.json()) as { text: string };
    expect(text).toContain('Most of the time was in Figma (1h 40m).');
    expect(text).toContain('Evidence: Shipped.');
    expect((await fetch(`${base}/preview`, { method: 'POST', body: '{}' })).status).toBe(403);
    await fetch(`${base}/approve?token=${review.token}`, {
      method: 'POST',
      body: JSON.stringify({ blocks: [], files: ['brief.md', '/etc/passwd'], evidence: 'Done' }),
    });
    expect(await review.decision).toMatchObject({ approved: true, files: ['brief.md'] });
  });
});
