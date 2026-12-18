import { describe, expect, it } from 'vitest';
import { createEmptyProject, loadProject, serializeProject } from '../src';

const path = (over: Record<string, unknown> = {}) => ({
  id: 'skisse-001',
  kind: 'path',
  points: [
    [0, 0],
    [10, 5],
    [20, 0],
  ],
  color: '#ffd43b',
  width: 2.5,
  ...over,
});

describe('frie skisser', () => {
  it('lagres og leses tilbake (linje, lukket form med fyll, tekst)', () => {
    const p = createEmptyProject('t');
    p.sketches = [
      path() as never,
      path({ id: 'skisse-002', closed: true, fill: '#00ff00' }) as never,
      {
        id: 'skisse-003',
        kind: 'text',
        points: [[1, 2]],
        color: '#ffffff',
        width: 1,
        text: 'Hall',
        sizeM: 3,
      } as never,
    ];
    const r = loadProject(JSON.parse(serializeProject(p)));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.project.sketches).toEqual(p.sketches);
  });
  it('filer uten skisser er uendret', () => {
    expect(JSON.parse(serializeProject(createEmptyProject('t'))).sketches).toBeUndefined();
  });
  it('avviser ugyldig farge, tykkelse, duplikat-ID og linje med ett punkt', () => {
    for (const sketches of [
      [path({ color: 'gul' })],
      [path({ width: 0 })],
      [path({ width: 99 })],
      [path(), path()],
      [path({ points: [[0, 0]] })],
    ]) {
      const p = createEmptyProject('t');
      p.sketches = sketches as never;
      expect(loadProject(JSON.parse(serializeProject(p))).ok).toBe(false);
    }
  });
});
