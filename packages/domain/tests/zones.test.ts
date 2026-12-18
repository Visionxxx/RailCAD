import { describe, expect, it } from 'vitest';
import { createEmptyProject, loadProject, serializeProject } from '../src';

const zone = (id: string, kind: 'allowed' | 'keepout', n = 4) => ({
  id,
  kind,
  name: id,
  points: Array.from({ length: n }, (_, i) => [i * 5, (i % 2) * 5] as [number, number]),
});

describe('soner (tomt og sperrede områder)', () => {
  it('lagres og leses tilbake uendret', () => {
    const p = createEmptyProject('t');
    p.zones = [zone('zone-001', 'allowed', 5), zone('zone-002', 'keepout')];
    const r = loadProject(JSON.parse(serializeProject(p)));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.project.zones).toEqual(p.zones);
  });
  it('filer uten soner er uendret (feltet utelates)', () => {
    expect(JSON.parse(serializeProject(createEmptyProject('t'))).zones).toBeUndefined();
  });
  it('avviser sone med færre enn 3 hjørner, ukjent type og duplikat-ID', () => {
    const base = createEmptyProject('t');
    for (const zones of [
      [zone('a', 'keepout', 2)],
      [{ ...zone('a', 'keepout'), kind: 'annet' }],
      [zone('a', 'keepout'), zone('a', 'allowed')],
    ]) {
      const r = loadProject(JSON.parse(serializeProject({ ...base, zones } as never)));
      expect(r.ok).toBe(false);
    }
  });
});
