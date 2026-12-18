import { describe, expect, it } from 'vitest';
import type { Sketch } from '@railcad/domain';
import { pickSketch } from '../src/tools/pick';

const line: Sketch = {
  id: 'a',
  kind: 'path',
  points: [
    [0, 0],
    [10, 0],
  ],
  color: '#ffffff',
  width: 2,
};
const box: Sketch = {
  id: 'b',
  kind: 'path',
  closed: true,
  fill: '#ff0000',
  points: [
    [20, 0],
    [30, 0],
    [30, 10],
    [20, 10],
  ],
  color: '#ffffff',
  width: 2,
};
const text: Sketch = {
  id: 't',
  kind: 'text',
  points: [[40, 0]],
  color: '#ffffff',
  width: 1,
  text: 'Hall',
  sizeM: 3,
};

describe('pickSketch', () => {
  it('treffer nær en linje, ikke langt unna', () => {
    expect(pickSketch([line], [5, 0.3], 0.5)).toBe('a');
    expect(pickSketch([line], [5, 3], 0.5)).toBeNull();
  });
  it('treffer inni en fylt form, men ikke inni en ufylt', () => {
    expect(pickSketch([box], [25, 5], 0.5)).toBe('b');
    expect(pickSketch([{ ...box, fill: undefined }], [25, 5], 0.5)).toBeNull();
  });
  it('treffer tekstboksen', () => {
    expect(pickSketch([text], [42, 1], 0.2)).toBe('t');
    expect(pickSketch([text], [60, 1], 0.2)).toBeNull();
  });
  it('øverste (sist tegnede) skisse vinner', () => {
    const over: Sketch = { ...line, id: 'over' };
    expect(pickSketch([line, over], [5, 0], 0.5)).toBe('over');
  });
});
