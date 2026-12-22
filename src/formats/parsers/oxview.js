/**
 * oxView's own file format (`.oxview`), as written by oxdna-viewer's
 * `makeOxViewJsonFile`: one JSON document carrying topology *and* configuration.
 *
 *   { date, box: [x, y, z],
 *     systems: [ { id, label?, strands: [
 *       { id, class: 'NucleicAcidStrand' | 'Peptide', end3, end5, label?,
 *         monomers: [ { id, type, class: 'DNA' | 'RNA' | 'AA',
 *                       p, a1, a3, n3?, n5?, bp?, cluster?, color?, label? } ] } ] } ],
 *     forces: [...], selections: [ [name, [id, ...]], ... ] }
 *
 * Things about it that are not obvious from the shape:
 *
 * - **Monomer ids are global and need not be contiguous**: they are oxView's
 *   element ids, which survive deletions and re-loads. They are remapped here to
 *   0..N-1 in file order, and every reference (`n3`, `n5`, `bp`, selections)
 *   goes through that map.
 * - **`p` is the centre of mass**, exactly what a `.dat` line holds, so the
 *   nucleotide renderer's oxDNA geometry applies unchanged.
 * - **`color` is written only for a custom colour.** Default strand colours are
 *   not serialised, so its presence means someone chose it.
 * - **Amino acids carry a1/a3, but they mean nothing** — oxView fills them with
 *   zeros or whatever the ANM `.dat` had. They are dropped, and the renderer
 *   draws an orientation-less monomer as a single bead.
 * - **An older version stored rendering buffers (`conf`) instead of `p`/`a1`/`a3`.**
 *   oxView itself only warns about it; recovering positions from instance
 *   buffers is not worth it here, so it is refused with a way forward.
 */

export class OxViewFormatError extends Error {
  constructor(message) {
    super(message);
    this.name = 'OxViewFormatError';
  }
}

const vec = (a) => (Array.isArray(a) && a.length >= 3 && a.every(Number.isFinite)
  ? { x: a[0], y: a[1], z: a[2] }
  : null);

const isZero = (v) => !v || (v.x === 0 && v.y === 0 && v.z === 0);

/** `0xRRGGBB` as oxView stores it (`Color.getHex()`), to `#rrggbb`. */
export const hexColour = (value) => (Number.isInteger(value) && value >= 0 && value <= 0xFFFFFF
  ? `#${value.toString(16).padStart(6, '0')}`
  : null);

/**
 * A cube around the structure, centred on it.
 *
 * Not the file's box. oxView writes 1000 for a design nobody has simulated, and
 * the box's only job here is to frame the structure: backdrop planes sit on its
 * walls and the axes scale with it, so a structure 20 units across in a box 1000
 * across renders as a speck in an empty room. Same rule mrdna uses.
 */
export function boxAround(particles) {
  let extent = 0;
  for (const axis of ['x', 'y', 'z']) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of particles) {
      if (p[axis] < lo) lo = p[axis];
      if (p[axis] > hi) hi = p[axis];
    }
    if (hi > lo) extent = Math.max(extent, hi - lo);
  }
  const side = extent * 1.5 + 4;
  return [side, side, side];
}

function parseDocument(text, name) {
  let data;
  try {
    data = typeof text === 'string' ? JSON.parse(text) : text;
  } catch (error) {
    throw new OxViewFormatError(`${name} is not valid JSON: ${error.message}`);
  }
  if (!data || !Array.isArray(data.systems)) {
    throw new OxViewFormatError(`${name} has no "systems" list, so it is not an oxView file.`);
  }
  return data;
}

/**
 * Parses one or more `.oxview` documents into one scene. oxView loads several
 * files as separate systems of one scene; so does this, in the order given.
 *
 * @param docs  `[{ name, text }]`, or a single JSON string
 * @returns {{ topData, particles, box, colors, selections, warnings }}
 *   `particles` are centred on `box` and never wrapped.
 */
export function parseOxView(docs) {
  const list = typeof docs === 'string' ? [{ name: 'file', text: docs }] : docs;

  const nucleotides = [];
  const particles = [];
  const particleTypes = [];
  const strands = [];
  const colors = new Map();
  const selections = [];
  const warnings = [];
  const counts = { DNA: 0, RNA: 0, AA: 0 };
  let fileBox = null;

  for (const { name, text } of list) {
    const data = parseDocument(text, name);
    if (vec(data.box)) fileBox = data.box.slice(0, 3);

    // Pass 1: number every monomer, so references can be resolved in pass 2
    // whatever order they appear in.
    const indexOf = new Map();
    const pending = [];
    for (const system of data.systems) {
      for (const strand of system.strands ?? []) {
        const monomers = Array.isArray(strand.monomers) ? strand.monomers : [];
        if (monomers.length === 0) continue;

        const typeIndex = particleTypes.length;
        const kind = strand.class === 'Peptide' ? 'AA' : (monomers[0].class === 'RNA' ? 'RNA' : 'DNA');
        const particleType = { typeIndex, count: monomers.length, patches: [], patchPositions: [] };
        particleTypes.push(particleType);
        strands.push({
          typeIndex,
          kind,
          count: monomers.length,
          label: strand.label ?? system.label ?? null,
        });

        for (const m of monomers) {
          if (!m.p && m.conf) {
            throw new OxViewFormatError(
              `${name} uses the old oxView format, which stores rendering buffers instead of positions. `
              + 'Open it in oxView and save it again to update it.');
          }
          const p = vec(m.p);
          if (!p) {
            throw new OxViewFormatError(`${name}: monomer ${m.id} has no position.`);
          }
          if (indexOf.has(m.id)) {
            warnings.push(`${name}: monomer id ${m.id} appears twice; later references resolve to the first.`);
          } else {
            indexOf.set(m.id, nucleotides.length);
          }

          const elementKind = m.class === 'AA' || kind === 'AA' ? 'AA' : (m.class === 'RNA' ? 'RNA' : 'DNA');
          counts[elementKind] += 1;
          const particle = { x: p.x, y: p.y, z: p.z, typeIndex, particleType };
          if (elementKind !== 'AA') {
            const a1 = vec(m.a1);
            const a3 = vec(m.a3);
            // A nucleotide without orientation is drawn as a bead rather than
            // guessed at.
            if (!isZero(a1) && !isZero(a3)) {
              particle.a1 = a1;
              particle.a3 = a3;
            }
          }

          const colour = hexColour(m.color);
          if (colour) colors.set(nucleotides.length, colour);

          const entry = {
            index: nucleotides.length,
            strandId: typeIndex,
            base: String(m.type ?? '?').toUpperCase(),
            kind: elementKind,
            n3: -1,
            n5: -1,
            bp: -1,
          };
          if (m.label) entry.label = m.label;
          nucleotides.push(entry);
          particles.push(particle);
          pending.push([entry, m]);
        }
      }
    }

    // Pass 2: references, now that every id has an index.
    const resolve = (id) => (id == null ? -1 : (indexOf.get(id) ?? -1));
    let dangling = 0;
    for (const [entry, m] of pending) {
      entry.n3 = resolve(m.n3);
      entry.n5 = resolve(m.n5);
      entry.bp = resolve(m.bp);
      if ((m.n3 != null && entry.n3 < 0) || (m.n5 != null && entry.n5 < 0)) dangling += 1;
    }
    if (dangling) {
      warnings.push(`${name}: ${dangling} monomers name a neighbour that is not in the file; left unbonded there.`);
    }

    (Array.isArray(data.selections) ? data.selections : []).forEach((selection, k) => {
      if (!Array.isArray(selection) || !Array.isArray(selection[1])) return;
      const indices = selection[1].map(id => indexOf.get(id)).filter(i => i !== undefined);
      if (indices.length === 0) return;
      selections.push({ name: String(selection[0] ?? `Selection ${k + 1}`), visible: true, indices });
    });
  }

  if (particles.length === 0) {
    throw new OxViewFormatError('The oxView file holds no monomers.');
  }

  // Centred on the box by centroid, as mrdna and oxDNA frames are. Never wrapped:
  // that would cut every strand that crossed a wall.
  const box = boxAround(particles);
  let cx = 0; let cy = 0; let cz = 0;
  for (const p of particles) { cx += p.x; cy += p.y; cz += p.z; }
  cx /= particles.length; cy /= particles.length; cz /= particles.length;
  for (const p of particles) {
    p.x += box[0] / 2 - cx;
    p.y += box[1] / 2 - cy;
    p.z += box[2] / 2 - cz;
  }

  const particleTypeMapping = particles.map(p => ({
    typeIndex: p.typeIndex, particleType: p.particleType,
  }));

  return {
    topData: {
      format: 'oxview',
      totalParticles: particles.length,
      typeCount: particleTypes.length,
      particleTypes,
      particleTypeMapping,
      nucleotides,
      strands,
      counts,
      fileBox,
    },
    particles,
    box,
    colors: colors.size ? colors : null,
    selections,
    warnings,
  };
}
