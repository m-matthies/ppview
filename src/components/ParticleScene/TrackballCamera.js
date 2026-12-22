import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { useThree, useFrame } from '@react-three/fiber';
import { TrackballControls } from 'three/examples/jsm/controls/TrackballControls.js';
import { rotateSpeedFor } from './trackballGain';

/** oxView's pan and zoom speeds (scene_setup.ts). Rotation: `trackballGain.js`. */
export const TRACKBALL_SETTINGS = { zoomSpeed: 2, panSpeed: 1.5 };


/**
 * Trackball camera controls, rendering exactly one frame per input.
 *
 * Why not drei's `<TrackballControls>`: under `frameloop="demand"` every
 * `invalidate()` *adds* a frame rather than coalescing with a pending one, and
 * the wrapper invalidates on every `change` event — which the controls fire
 * from inside `update()`, i.e. from inside the frame that already shows the
 * move. Together with the request that started the frame, that rendered 2.2
 * frames per pointer move and 4 per wheel tick, every one after the first an
 * identical redraw of the whole scene.
 *
 * Here input requests the frame and nothing else does: a pointer move during a
 * gesture (mouse or touch) or a wheel tick asks for one, unless one is already
 * pending, and the frame applies it by calling `update()` before drawing.
 * `change` is ignored. Anything that moves the camera itself (framing a
 * selection) calls `update()` and `invalidate()` on its own.
 *
 * Trackball's A/S/D drag modifiers are disabled: they collide with the
 * Q/A W/S E/D particle-shift shortcuts.
 */
const TrackballCamera = forwardRef(function TrackballCamera(_props, ref) {
  const { camera, gl, invalidate, size } = useThree();
  const pending = useRef(false);

  const controls = useMemo(() => {
    // No element yet: connecting attaches listeners, which belongs in an effect.
    const c = new TrackballControls(camera);
    Object.assign(c, TRACKBALL_SETTINGS);
    // The camera stops when the pointer does. Without this the last rotation
    // keeps applying for frames after release — the view coasts past where it
    // was let go, and each coasting frame is a full redraw.
    c.staticMoving = true;
    c.keys = [];
    return c;
  }, [camera]);

  useImperativeHandle(ref, () => controls, [controls]);

  useEffect(() => {
    const el = gl.domElement;
    controls.domElement = el;
    controls.connect();

    const request = () => {
      if (pending.current) return;
      pending.current = true;
      invalidate();
    };
    let gesture = false;
    const onStart = () => { gesture = true; };
    const onEnd = () => { gesture = false; };
    // Trackball captures the pointer on press, so every move of a gesture —
    // mouse or touch, on the canvas or off it — arrives here.
    const onMove = () => { if (gesture) request(); };

    controls.addEventListener('start', onStart);
    controls.addEventListener('end', onEnd);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('wheel', request, { passive: true });
    return () => {
      controls.removeEventListener('start', onStart);
      controls.removeEventListener('end', onEnd);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('wheel', request);
      controls.dispose();
    };
  }, [controls, gl, invalidate]);

  // Pointer positions are normalised against the canvas rectangle, read once;
  // and the rotation gain depends on its shape.
  useEffect(() => {
    controls.handleResize();
    controls.rotateSpeed = rotateSpeedFor(size.width, size.height);
  }, [controls, size]);

  // Before anything else in the frame, so lights, occlusion and the renderer
  // all see the camera where the input put it.
  useFrame(() => {
    pending.current = false;
    controls.update();
  }, -1);

  return null;
});

export default TrackballCamera;
