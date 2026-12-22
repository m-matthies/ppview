import { loadSimulation } from './loadSimulation';
import { createLoadTokens, runLoad } from './staleness';
import { classifyDrop } from './resolveFiles';
import { detectFileType } from '../formats/detection/detectFileType';
import { categorizeFiles } from '../formats/detection/categorize';
import { isOxViewFile } from '../formats/detection/signatures';
import { rendererFor, isPeriodic } from '../formats/registry';
import OxDNANucleotides from '../components/OxDNANucleotides';
import { COMPUTED_VIEW } from '../store/overlayStore';

// jsdom's Blob has no text(), so files are faked with the calls made of them.
const textFile = (name, text) => {
  const bytes = new TextEncoder().encode(text);
  return {
    name,
    size: bytes.length,
    text: async () => text,
    slice: (a = 0, b = bytes.length) => {
      const part = bytes.slice(a, b);
      return {
        arrayBuffer: async () => part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength),
        text: async () => new TextDecoder().decode(part),
      };
    },
  };
};

const monomer = (id, extra) => ({
  id, type: 'A', class: 'DNA', p: [id, 0, 0], a1: [1, 0, 0], a3: [0, 0, 1], ...extra,
});
const oxview = ({ color, selections = [] } = {}) => JSON.stringify({
  date: '2026-01-01T00:00:00.000Z',
  box: [100, 100, 100],
  systems: [{ id: 0, strands: [{ id: 0, class: 'NucleicAcidStrand', end3: 2, end5: 0, monomers: [
    monomer(0, { n3: 1, ...(color ? { color } : {}) }),
    monomer(1, { n5: 0, n3: 2 }),
    monomer(2, { n5: 1 }),
  ] }] }],
  forces: [],
  selections,
});

const sceneOf = () => {
  const calls = { overlays: [] };
  const record = (key) => (value) => { calls[key] = value; };
  return {
    calls,
    setTopData: record('topData'),
    setPositions: record('positions'),
    setCurrentBoxSize: record('boxSize'),
    setCurrentTime: record('time'),
    setCurrentEnergy: record('energy'),
    setConfigIndex: record('configIndex'),
    setConfigTimes: record('configTimes'),
    setTotalConfigs: record('totalConfigs'),
    setTrajFile: record('trajFile'),
    setFormatParticleRadius: record('formatRadius'),
    addOverlay: (o) => { calls.overlays.push(o); calls.active = o.name; return o; },
    setActiveOverlay: (id) => { calls.active = id; },
  };
};

const load = async (files) => {
  const categorized = categorizeFiles(await Promise.all(
    files.map(async file => ({ file, type: await detectFileType(file) }))));
  const scene = sceneOf();
  const outcome = await runLoad(() => loadSimulation({
    files, categorized, signal: createLoadTokens().begin(), scene,
  }));
  return { outcome, scene, categorized };
};

describe('oxView detection', () => {
  it('recognises a .oxview by name or by content, and not a clusters file', async () => {
    expect(await detectFileType(textFile('design.oxview', oxview()))).toBe('oxview');
    expect(await detectFileType(textFile('design.json', oxview()))).toBe('oxview');
    expect(await detectFileType(textFile('c.json', '{"clusters": [{"particles": [0]}]}'))).toBe('clusters');
    expect(isOxViewFile(['{"systems": []}'], 'x.json')).toBe(false);
  });

  it('counts as a simulation, so it replaces the scene', () => {
    expect(classifyDrop({ oxviewFiles: [{}] }, { sceneIsLoaded: true })).toBe('simulation');
  });

  it('is drawn by the nucleotide renderer, and is not periodic', () => {
    const topData = { format: 'oxview', nucleotides: [{}] };
    expect(rendererFor(topData)).toBe(OxDNANucleotides);
    expect(isPeriodic(topData)).toBe(false);
    // The plain .top path keeps its own entry.
    expect(isPeriodic({ format: 'oxdna_nucleotide', nucleotides: [{}] })).toBe(true);
  });
});

describe('loading an oxView file', () => {
  it('sets up a one-frame scene from the file alone', async () => {
    const { outcome, scene } = await load([textFile('design.oxview', oxview())]);
    expect(outcome.ok).toBe(true);
    const { topData, positions, boxSize, totalConfigs, configIndex, trajFile } = scene.calls;
    expect(topData.format).toBe('oxview');
    expect(topData.nucleotides.map(n => n.n3)).toEqual([1, 2, -1]);
    expect(positions).toHaveLength(3);
    expect(positions[0].a1).toEqual({ x: 1, y: 0, z: 0 });
    expect(boxSize).toEqual([7, 7, 7]);         // extent 2 -> 2 * 1.5 + 4
    expect(totalConfigs).toBe(1);
    expect(configIndex).toEqual([0]);
    // No trajectory: the frame effect must not try to read one.
    expect(trajFile).toBeUndefined();
    expect(scene.calls.overlays).toEqual([]);
  });

  it('shows oxView custom colours as the active view', async () => {
    const { scene } = await load([textFile('design.oxview', oxview({ color: 0x123456 }))]);
    const [overlay] = scene.calls.overlays;
    expect(overlay).toMatchObject({ name: 'design colours', kind: 'colors' });
    expect([...overlay.colors]).toEqual([[0, '#123456']]);
    expect(scene.calls.active).toBe('design colours');
  });

  it('offers selections as clusters without making them the view', async () => {
    const { scene } = await load([
      textFile('design.oxview', oxview({ selections: [['tip', [2]]] })),
    ]);
    const [overlay] = scene.calls.overlays;
    expect(overlay.kind).toBe('clusters');
    expect(overlay.clusters).toEqual([{ name: 'tip', visible: true, indices: [2] }]);
    expect(scene.calls.active).toBe(COMPUTED_VIEW);
  });

  it('reports a malformed file as a load error, not a crash', async () => {
    const bad = JSON.stringify({ box: [1, 1, 1], systems: [{ id: 0, strands: [
      { id: 0, class: 'NucleicAcidStrand', monomers: [{ id: 0, type: 'A', class: 'DNA', conf: {} }] },
    ] }] });
    const { outcome } = await load([textFile('old.oxview', bad)]);
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toMatch(/old oxView format/);
  });
});
