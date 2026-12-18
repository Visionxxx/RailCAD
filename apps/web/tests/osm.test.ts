import { describe, expect, it } from 'vitest';
import { parseOsm } from '../src/io/osm';

const xml = `<?xml version="1.0"?>
<osm version="0.6">
 <bounds minlat="59.9411" minlon="10.8689" maxlat="59.9459" maxlon="10.8767"/>
 <node id="1" lat="59.9435" lon="10.8728"/>
 <node id="2" lat="59.9436" lon="10.8730"/>
 <node id="3" lat="59.9436" lon="10.8728"/>
 <node id="4" lat="59.9437" lon="10.8729"/>
 <way id="10"><nd ref="1"/><nd ref="2"/><tag k="railway" v="rail"/></way>
 <way id="11"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="1"/><tag k="building" v="yes"/></way>
 <way id="12"><nd ref="1"/><nd ref="4"/><tag k="name" v="uten kategori"/></way>
</osm>`;

describe('parseOsm', () => {
  it('projiserer til meter rundt avrundet referansepunkt og sorterer i lag', () => {
    const r = parseOsm(xml, 'test');
    if ('error' in r) throw new Error(r.error);
    expect(r.reference).toEqual({ lat: 59.9435, lon: 10.8728 });
    expect(r.background.prims).toHaveLength(2); // jernbane + bygg; uten kategori hoppes over
    const rail = r.background.prims[0] as readonly [string, number, number, number[]];
    expect(rail[1]).toBe(0);
    expect(rail[3][0]).toBeCloseTo(0, 6); // node 1 ligger i origo
    expect(rail[3][1]).toBeCloseTo(0, 6);
    // 0,0001° bredde ≈ 11 m nord; 0,0002° lengde ≈ 11 m øst ved 60° N
    expect(rail[3][4]).toBeCloseTo(11.06, 1);
    expect(rail[3][3]).toBeCloseTo(11.1, 0);
    const bld = r.background.prims[1] as readonly [string, number, number, number[]];
    expect(bld[2]).toBe(1); // lukket
    expect(bld[3]).toHaveLength(9); // 3 hjørner uten gjentatt startpunkt
  });
  it('gir feilmelding for fil uten OSM-data', () => {
    expect('error' in parseOsm('<html></html>', 'x')).toBe(true);
  });
});

describe('parseOsm med kartreferanse', () => {
  it('bruker toLocal i stedet for flat jord, og osmCenter finner midten', async () => {
    const { osmCenter } = await import('../src/io/osm');
    const c = osmCenter(xml);
    expect(c?.lat).toBeCloseTo(59.9435, 4);
    expect(c?.lon).toBeCloseTo(10.8728, 4);
    const r = parseOsm(xml, 'test', { toLocal: (lon, lat) => [lon * 1000, lat * 1000] });
    if ('error' in r) throw new Error(r.error);
    const rail = r.background.prims[0] as readonly [string, number, number, number[]];
    expect(rail[3][0]).toBeCloseTo(10872.8, 3);
    expect(rail[3][1]).toBeCloseTo(59943.5, 3);
  });
});
