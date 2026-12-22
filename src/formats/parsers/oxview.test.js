import { parseOxView, OxViewFormatError, hexColour } from './oxview';

// A 2 bp duplex and a 3-residue peptide, shaped as oxdna-viewer writes them:
// ids are global and deliberately non-contiguous, monomers list references by
// id, and only a custom-coloured monomer carries `color`.
const nt = (id, type, p, extra = {}) => ({
  id, type, class: 'DNA', p, a1: [1, 0, 0], a3: [0, 0, 1], cluster: 1, ...extra,
});
const aa = (id, type, p, extra = {}) => ({
  id, type, class: 'AA', p, a1: [0, 0, 0], a3: [0, 0, 0], ...extra,
});

const doc = (overrides = {}) => ({
  date: '2026-01-01T00:00:00.000Z',
  box: [1000, 1000, 1000],
  systems: [{
    id: 0,
    strands: [
      { id: 0, class: 'NucleicAcidStrand', end3: 11, end5: 10, monomers: [
        nt(10, 'A', [0, 0, 0], { n3: 11, bp: 21, color: 0xff0000 }),
        nt(11, 'T', [0, 0, 0.39], { n5: 10, bp: 20 }),
      ] },
      { id: 1, class: 'NucleicAcidStrand', end3: 21, end5: 20, monomers: [
        nt(20, 'a', [1, 0, 0.39], { n3: 21, bp: 11 }),
        nt(21, 'T', [1, 0, 0], { n5: 20, bp: 10 }),
      ] },
      { id: -1, class: 'Peptide', end3: 32, end5: 30, monomers: [
        aa(30, 'K', [5, 5, 5], { n3: 31 }),
        aa(31, 'L', [5, 5, 5.4], { n5: 30, n3: 32 }),
        aa(32, 'M', [5, 5, 5.8], { n5: 31 }),
      ] },
    ],
  }],
  forces: [],
  selections: [['ends', [10, 32, 999]], ['empty', [999]]],
  ...overrides,
});

const parse = (d = doc()) => parseOxView(JSON.stringify(d));

describe('parseOxView', () => {
  it('numbers monomers in file order and resolves references through the ids', () => {
    const { topData } = parse();
    expect(topData.format).toBe('oxview');
    expect(topData.totalParticles).toBe(7);
    const n = topData.nucleotides;
    expect(n.map(x => x.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(n[0]).toMatchObject({ base: 'A', kind: 'DNA', n3: 1, n5: -1, bp: 3 });
    expect(n[1]).toMatchObject({ n3: -1, n5: 0, bp: 2 });
    expect(n[2].base).toBe('A');                 // upper-cased, as the .top parser does
    expect(n[4]).toMatchObject({ kind: 'AA', n3: 5, n5: -1 });
    expect(n[6]).toMatchObject({ kind: 'AA', n3: -1, n5: 5 });
  });

  it('gives each strand its own type, for strand colours and the legend', () => {
    const { topData, particles } = parse();
    expect(topData.typeCount).toBe(3);
    expect(particles.map(p => p.typeIndex)).toEqual([0, 0, 1, 1, 2, 2, 2]);
    expect(topData.particleTypeMapping[4].particleType.count).toBe(3);
    expect(topData.strands.map(s => s.kind)).toEqual(['DNA', 'DNA', 'AA']);
    expect(topData.counts).toEqual({ DNA: 4, RNA: 0, AA: 3 });
  });

  it('keeps nucleotide orientation and drops the meaningless one on amino acids', () => {
    const { particles } = parse();
    expect(particles[0].a1).toEqual({ x: 1, y: 0, z: 0 });
    expect(particles[0].a3).toEqual({ x: 0, y: 0, z: 1 });
    expect(particles[4].a1).toBeUndefined();
    expect(particles[4].a3).toBeUndefined();
  });

  it('centres the structure in a box made around it, without wrapping', () => {
    const { particles, box, topData } = parse();
    expect(topData.fileBox).toEqual([1000, 1000, 1000]);
    // Extent is 5.8 (z), so 5.8 * 1.5 + 4.
    expect(box[0]).toBeCloseTo(12.7);
    const mean = (k) => particles.reduce((s, p) => s + p[k], 0) / particles.length;
    expect(mean('x')).toBeCloseTo(box[0] / 2);
    expect(mean('z')).toBeCloseTo(box[2] / 2);
    // Relative positions survive exactly.
    expect(particles[1].z - particles[0].z).toBeCloseTo(0.39);
  });

  it('reports custom colours by index, and only those', () => {
    const { colors } = parse();
    expect([...colors.entries()]).toEqual([[0, '#ff0000']]);
    const plain = doc();
    delete plain.systems[0].strands[0].monomers[0].color;
    expect(parse(plain).colors).toBeNull();
  });

  it('turns named selections into clusters of indices, dropping unknown ids', () => {
    const { selections } = parse();
    expect(selections).toEqual([{ name: 'ends', visible: true, indices: [0, 6] }]);
  });

  it('merges several files as separate systems, each with its own ids', () => {
    const a = JSON.stringify(doc());
    const b = JSON.stringify(doc({ selections: [] }));
    const { topData } = parseOxView([{ name: 'a.oxview', text: a }, { name: 'b.oxview', text: b }]);
    expect(topData.totalParticles).toBe(14);
    expect(topData.typeCount).toBe(6);
    // The second file's id 10 is its own, not the first file's.
    expect(topData.nucleotides[7]).toMatchObject({ n3: 8, bp: 10 });
  });

  it('leaves a neighbour outside the file unbonded and says so', () => {
    const d = doc();
    d.systems[0].strands[0].monomers[1].n3 = 12345;
    const { topData, warnings } = parse(d);
    expect(topData.nucleotides[1].n3).toBe(-1);
    expect(warnings.join()).toMatch(/not in the file/);
  });

  it('refuses the old buffer-based format with a way forward', () => {
    const d = doc();
    const m = d.systems[0].strands[0].monomers[0];
    delete m.p;
    m.conf = { cmOffsets: [0, 0, 0] };
    expect(() => parse(d)).toThrow(/save it again/);
  });

  it('refuses JSON that is not an oxView file', () => {
    expect(() => parseOxView('{"clusters": []}')).toThrow(OxViewFormatError);
    expect(() => parseOxView('not json')).toThrow(/not valid JSON/);
    expect(() => parse(doc({ systems: [] }))).toThrow(/no monomers/);
  });

  it('converts oxView hex integers to #rrggbb', () => {
    expect(hexColour(0x00ff00)).toBe('#00ff00');
    expect(hexColour(0x0000ab)).toBe('#0000ab');
    expect(hexColour(-1)).toBeNull();
    expect(hexColour('red')).toBeNull();
  });
});
