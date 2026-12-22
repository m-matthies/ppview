// Kept apart from TrackballCamera so it can be tested without loading three's
// ESM controls, which Jest under Create React App does not transform.

/**
 * Rotation gain matching the orbit controls this replaced, per pixel dragged.
 *
 * Trackball turns by `rotateSpeed` radians per unit of pointer travel, where
 * the canvas is 2 units wide; orbit turned 2π per canvas *height*. oxView's 1.5
 * therefore turned the structure 3.4x less than the hand moved on a 16:10
 * canvas — the camera visibly trailing the pointer, which reads as lag. Equal
 * per-pixel rotation needs `π · width / height`, so it holds at any aspect.
 */
export const rotateSpeedFor = (width, height) => (
  width > 0 && height > 0 ? Math.PI * (width / height) : 1.5
);
