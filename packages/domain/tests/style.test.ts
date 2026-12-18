import { describe, expect, it } from 'vitest';
import { createEmptyProject, loadProject, serializeProject } from '../src';

const track = (style?: unknown) => ({
  id: 'track-001',
  type: 'track_segment',
  geometry: { kind: 'line', start: [0, 0], headingRad: 0, lengthM: 10 },
  ...(style === undefined ? {} : { style }),
});

describe('stil (farge og tykkelse) på spor', () => {
  it('lagres og leses tilbake', () => {
    const p = createEmptyProject('t');
    p.objects = [track({ color: '#ff0000', width: 3 }) as never];
    const r = loadProject(JSON.parse(serializeProject(p)));
    expect(r.ok).toBe(true);
    if (r.ok)
      expect((r.project.objects[0] as { style?: unknown }).style).toEqual({
        color: '#ff0000',
        width: 3,
      });
  });
  it('avviser ugyldig farge og tykkelse', () => {
    for (const style of [{ color: 'rød' }, { color: '#12345' }, { width: 0 }, { width: 99 }]) {
      const p = createEmptyProject('t');
      p.objects = [track(style) as never];
      expect(loadProject(JSON.parse(serializeProject(p))).ok).toBe(false);
    }
  });
  it('filer uten stil er uendret', () => {
    const p = createEmptyProject('t');
    p.objects = [track() as never];
    expect(JSON.parse(serializeProject(p)).objects[0].style).toBeUndefined();
  });
});
