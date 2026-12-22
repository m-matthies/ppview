import { parseOxView, OxViewFormatError } from '../formats/parsers/oxview';
import { clusterOverlayFromFile } from '../utils/overlays';
import { COMPUTED_VIEW } from '../store/overlayStore';
import { step, LoadError } from './staleness';

const stem = (name) => name.replace(/\.[^.]*$/, '');

/**
 * One or more `.oxview` files. Self-contained like MGL and mrdna — topology and
 * configuration are one JSON document — so it sets the whole scene up here, as
 * a single frame.
 *
 * What oxView stores beyond the structure comes through as overlays, so it
 * reaches every control that already understands one:
 * - custom monomer colours become a colour view, and the active one — they are
 *   what the file looked like in oxView;
 * - named selections become a cluster set, so the pane can list, show and hide
 *   them.
 */
export async function loadOxView(categorized, signal, scene, status) {
  const files = categorized.oxviewFiles;
  status(files.length > 1 ? `Reading ${files.length} oxView files` : 'Reading the oxView file');

  const docs = [];
  for (const file of files) {
    // eslint-disable-next-line no-await-in-loop
    docs.push({ name: file.name, text: await step(signal, file.text()) });
  }

  let parsed;
  try {
    parsed = parseOxView(docs);
  } catch (error) {
    if (error instanceof OxViewFormatError) throw new LoadError(error.message);
    throw error;
  }
  parsed.warnings.forEach(w => console.warn(w));

  const { topData, particles, box, colors, selections } = parsed;
  const name = files.length === 1 ? stem(files[0].name) : 'oxView';

  scene.setTopData(topData);
  scene.setPositions(particles);
  scene.setCurrentBoxSize(box);
  scene.setCurrentTime(0);
  scene.setCurrentEnergy([0]);
  scene.setConfigIndex([0]);
  scene.setTotalConfigs(1);

  if (selections.length) {
    scene.addOverlay?.(clusterOverlayFromFile({
      name: `${name} selections`,
      clusters: selections,
      colorScheme: null,
    }));
  }
  if (colors) {
    scene.addOverlay?.({
      name: `${name} colours`,
      kind: 'colors',
      colors,
      summary: 'as coloured in oxView',
    });
  } else if (selections.length) {
    // Adding an overlay makes it the view. Selections are something to pick
    // from, not how the structure looked, so strand colours stay on.
    scene.setActiveOverlay?.(COMPUTED_VIEW);
  }
}
