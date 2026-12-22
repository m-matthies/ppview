import { rotateSpeedFor } from './trackballGain';

// Trackball: rotateSpeed radians per unit of pointer travel, the canvas being 2
// units wide. Orbit, which this replaced: 2π per canvas height.
const trackballRadiansPerPixel = (w, h) => (2 / w) * rotateSpeedFor(w, h);
const orbitRadiansPerPixel = (w, h) => (2 * Math.PI) / h;

describe('rotateSpeedFor', () => {
  it.each([[1440, 900], [900, 1440], [1000, 1000], [3840, 1080]])(
    'turns a %ix%i drag as far as the orbit controls did', (w, h) => {
      expect(trackballRadiansPerPixel(w, h)).toBeCloseTo(orbitRadiansPerPixel(w, h), 10);
    });

  it('falls back to oxView\'s speed before the canvas has a size', () => {
    expect(rotateSpeedFor(0, 0)).toBe(1.5);
  });
});
