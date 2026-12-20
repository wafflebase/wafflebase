import { TemplateViewDedupe } from './template-view-dedupe';

describe('TemplateViewDedupe', () => {
  it('counts a viewer once per listing within the window', () => {
    let now = 0;
    const dedupe = new TemplateViewDedupe(1_000, 100, () => now);
    expect(dedupe.take('a', 'ip:1')).toBe(true);
    expect(dedupe.take('a', 'ip:1')).toBe(false);
    expect(dedupe.take('b', 'ip:1')).toBe(true);
    expect(dedupe.take('a', 'ip:2')).toBe(true);
    now = 999;
    expect(dedupe.take('a', 'ip:1')).toBe(false);
  });

  it('counts again once the window has passed', () => {
    let now = 0;
    const dedupe = new TemplateViewDedupe(1_000, 100, () => now);
    dedupe.take('a', 'ip:1');
    now = 1_000;
    expect(dedupe.take('a', 'ip:1')).toBe(true);
  });

  it('forgets the oldest viewer rather than growing past its cap', () => {
    const dedupe = new TemplateViewDedupe(60_000, 2, () => 0);
    dedupe.take('a', 'ip:1');
    dedupe.take('a', 'ip:2');
    dedupe.take('a', 'ip:3'); // evicts ip:1
    expect(dedupe.take('a', 'ip:3')).toBe(false);
    expect(dedupe.take('a', 'ip:1')).toBe(true);
  });
});
