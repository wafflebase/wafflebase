import { describe, expect, it } from 'vitest';
import { toPlainValue } from '../../src/model/workbook/plain-value';

describe('toPlainValue', () => {
  it('reads a record whose keys cannot be listed', () => {
    // Two people who create the same key at once can leave a proxy like this.
    const record = new Proxy(
      { toJSON: () => '{"B":{"smooth":true}}' },
      {
        ownKeys() {
          throw new TypeError("'ownKeys' on proxy: trap returned duplicate entries");
        },
      },
    );
    expect(toPlainValue({ seriesStyles: record })).toEqual({
      seriesStyles: { B: { smooth: true } },
    });
  });
});
