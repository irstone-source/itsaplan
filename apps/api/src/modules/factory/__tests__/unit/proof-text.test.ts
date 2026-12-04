import { describe, expect, it } from 'bun:test';
import { proofText } from '../../service';

const input = {
  greeting: 'Olive Owner',
  orderNumber: 'ORD-0007',
  packetTitle: 'Profile website build',
  completedOn: new Date('2026-12-04T10:00:00Z'),
  summary: 'We built and launched the profile site.',
  hours: null,
  docketNumber: 'D-CON-12-001',
  orderUrl: 'https://plan.example/order/abc',
  approverName: 'Jo Lead',
};

describe('proofText', () => {
  it('fills the template', () => {
    expect(proofText(input)).toBe(
      [
        'Hello Olive Owner,',
        '',
        'Your order ORD-0007 has moved on.',
        '',
        'Profile website build was completed on 4 December 2026.',
        '',
        'What was done:',
        'We built and launched the profile site.',
        '',
        'Proof reference: D-CON-12-001',
        'Follow your order: https://plan.example/order/abc',
        '',
        'Jo Lead',
        'Cambray Design',
      ].join('\n'),
    );
  });

  it('adds the time spent after what was done, with one decimal', () => {
    const text = proofText({ ...input, hours: 3 });
    expect(text).toContain('We built and launched the profile site.\n\nTime spent: 3.0 hours\n\n');
  });

  it('has no em or en dash', () => {
    expect(proofText({ ...input, hours: 1.5 })).not.toMatch(/[–—]/);
  });
});
