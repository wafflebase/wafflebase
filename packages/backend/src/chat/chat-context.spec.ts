import { BadRequestException } from '@nestjs/common';
import { assembleWindow, exactlyOneAnchor, splitLimit } from './chat-context';

describe('exactlyOneAnchor', () => {
  it('takes each anchor alone', () => {
    expect(exactlyOneAnchor({ message: 'm1' })).toEqual({
      kind: 'message',
      id: 'm1',
    });
    expect(exactlyOneAnchor({ around: 0 })).toEqual({ kind: 'around', seq: 0 });
    expect(exactlyOneAnchor({ at: '2026-10-02T00:00:00Z' })).toEqual({
      kind: 'at',
      at: new Date('2026-10-02T00:00:00Z'),
    });
  });

  it.each([
    [{}],
    [{ message: 'm1', around: 3 }],
    [{ around: 3, at: '2026-10-02T00:00:00Z' }],
    [{ message: 'm1', around: 3, at: '2026-10-02T00:00:00Z' }],
  ])('refuses none or several: %j', (q) => {
    expect(() => exactlyOneAnchor(q)).toThrow(BadRequestException);
  });

  it('refuses an at that is not a real instant', () => {
    expect(() => exactlyOneAnchor({ at: 'not a date' })).toThrow(
      BadRequestException,
    );
  });

  it('ignores thread and limit when counting anchors', () => {
    expect(exactlyOneAnchor({ message: 'm1', thread: 't', limit: 3 }).kind).toBe(
      'message',
    );
  });
});

describe('splitLimit', () => {
  it.each([
    [1, 0, 1],
    [2, 0, 2],
    [3, 1, 2],
    [5, 2, 3],
    [50, 24, 26],
    [100, 49, 51],
  ])('limit %i → %i older, %i newer (anchor included)', (limit, o, n) => {
    expect(splitLimit(limit)).toEqual({ older: o, newer: n });
  });
});

describe('assembleWindow', () => {
  const split = { older: 2, newer: 3 };

  it('is ascending and flags both sides from the extra row', () => {
    expect(assembleWindow([4, 3, 2], [5, 6, 7, 8], split)).toEqual({
      rows: [3, 4, 5, 6, 7],
      hasOlder: true,
      hasNewer: true,
    });
  });

  it('exactly at the limit there is nothing beyond', () => {
    expect(assembleWindow([4, 3], [5, 6, 7], split)).toEqual({
      rows: [3, 4, 5, 6, 7],
      hasOlder: false,
      hasNewer: false,
    });
  });

  it('short sides at both ends of the channel', () => {
    expect(assembleWindow([], [1], split)).toEqual({
      rows: [1],
      hasOlder: false,
      hasNewer: false,
    });
  });
});
