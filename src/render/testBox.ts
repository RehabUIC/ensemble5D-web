// testBox.ts — a placeholder box, so we can see the 3D view works.
// In the next step the volume (the real data) takes its place.
import * as THREE from 'three';

/** A box the size of the volume's frame: a see-through face colour and bright edges. */
export function createTestBox(): THREE.Group {
  const group = new THREE.Group();

  const geometry = new THREE.BoxGeometry(1, 1, 1);

  // the faces: lit, a little transparent
  const faces = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ color: '#4fb3ff', transparent: true, opacity: 0.35 }),
  );
  group.add(faces);

  // the edges: a yellow outline like the volume frame in the Unity viewer
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geometry),
    new THREE.LineBasicMaterial({ color: '#ffd23f' }),
  );
  group.add(edges);

  return group;
}

/** Light for lit materials: a soft light from everywhere plus one from above-front. */
export function createLights(): THREE.Light[] {
  const sun = new THREE.DirectionalLight('#ffffff', 2.5);
  sun.position.set(2, 3, 2);
  return [new THREE.AmbientLight('#ffffff', 0.6), sun];
}
