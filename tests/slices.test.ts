import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  boxToSlice,
  dataAxisDirs,
  slicePlanes,
  sliceLayout,
  sliceToBox,
} from '../src/render/slicePlanes';

// the big volume's box: the data's shape, with the data's z pointing away from the viewer (a mirror in z)
const BOX = new THREE.Vector3(1, 0.53, -0.59);
const rad = THREE.MathUtils.degToRad;
const turn = (x: number, y: number, z: number) =>
  new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(x), rad(y), rad(z)));

describe('slice guides: which cut is which', () => {
  it('no initial offset: sagittal cuts across x, coronal across z (both with y up), axial across y', () => {
    const { sagittal, coronal, axial } = slicePlanes(dataAxisDirs(BOX, turn(0, 0, 0)));
    // seen from above: x to the right as in the volume over it, and z (growing away from the viewer) upward
    expect(axial).toEqual({ n: 1, h: 0, hs: 1, v: 2, vs: 1 });
    // seen from the left: the data's z grows away from the viewer, so it grows to the left on the panel
    expect(sagittal).toEqual({ n: 0, h: 2, hs: -1, v: 1, vs: 1 });
    expect(coronal).toEqual({ n: 2, h: 0, hs: 1, v: 1, vs: 1 });
  });

  it('a quarter turn about Y swaps the two cuts', () => {
    const { sagittal, coronal } = slicePlanes(dataAxisDirs(BOX, turn(0, 90, 0)));
    expect(sagittal.n).toBe(2);
    expect(coronal.n).toBe(0);
    expect(sagittal.v).toBe(1);
    expect(coronal.v).toBe(1);
  });

  it('a quarter turn about X lays y along the depth: the coronal cut is across y', () => {
    const { sagittal, coronal } = slicePlanes(dataAxisDirs(BOX, turn(90, 0, 0)));
    expect(sagittal.n).toBe(0);
    expect(coronal.n).toBe(1);
    expect(coronal.v).toBe(2);
  });

  it('every offset of quarter turns gives three cuts across the three axes, sharing sides as they stand', () => {
    for (const x of [0, 90, 180, 270])
      for (const y of [0, 90, 180, 270])
        for (const z of [0, 90, 180, 270]) {
          const { sagittal, coronal, axial } = slicePlanes(dataAxisDirs(BOX, turn(x, y, z)));
          for (const p of [sagittal, coronal, axial])
            expect([p.n, p.h, p.v].sort()).toEqual([0, 1, 2]);
          expect([sagittal.n, coronal.n, axial.n].sort()).toEqual([0, 1, 2]);
          // the axial cut under the volume: the axis across it is the coronal cut's, the same way
          expect([axial.h, axial.hs]).toEqual([coronal.h, coronal.hs]);
          expect(sagittal.v).toBe(coronal.v);
          expect(sagittal.h).toBe(coronal.n);
          expect(coronal.h).toBe(sagittal.n);
        }
  });
});

describe('slice guides: panel points and volume points', () => {
  const { sagittal, coronal, axial } = slicePlanes(dataAxisDirs(BOX, turn(0, 0, 0)));
  const at = new THREE.Vector3(0.1, -0.2, 0.3);

  it('the volume point of the cut is where its crosshair stands', () => {
    expect(boxToSlice(coronal, at).u).toBeCloseTo(0.6);
    expect(boxToSlice(coronal, at).v).toBeCloseTo(0.3);
    expect(boxToSlice(sagittal, at).u).toBeCloseTo(0.2); // z = 0.3: far from the viewer, so left on the panel
    expect(boxToSlice(sagittal, at).v).toBeCloseTo(0.3);
    expect(boxToSlice(axial, at).u).toBeCloseTo(0.6); // as on the coronal cut
    expect(boxToSlice(axial, at).v).toBeCloseTo(0.8); // far from the viewer: high on the panel
  });

  it('a panel point gives a volume point in the same cut', () => {
    const p = sliceToBox(coronal, 0.25, 0.75, at);
    expect(p.toArray()).toEqual([-0.25, 0.25, 0.3]); // z kept: the coronal cut is across z
    const q = sliceToBox(sagittal, 1, 0, at);
    expect(q.toArray()).toEqual([0.1, -0.5, -0.5]); // right edge: the face nearest the viewer (z = 0)
  });

  it('there and back again, under every offset', () => {
    for (const y of [0, 90, 180, 270])
      for (const x of [0, 90]) {
        const planes = slicePlanes(dataAxisDirs(BOX, turn(x, y, 0)));
        for (const plane of [planes.sagittal, planes.coronal, planes.axial]) {
          const { u, v } = boxToSlice(plane, at);
          const back = sliceToBox(plane, u, v, at);
          expect(back.distanceTo(at)).toBeLessThan(1e-9);
        }
      }
  });
});

describe('slice guides: where the panels stand', () => {
  // a volume 1 wide, 0.5 tall, 0.6 deep
  const size = {
    sagittal: [0.6, 0.5] as [number, number],
    coronal: [1, 0.5] as [number, number],
    axial: [1, 0.6] as [number, number],
  };
  const beside = 0.65;
  const below = 0.3;
  const roomy = { left: 2, right: 2, down: 2, label: 0.05 };

  it('with room everywhere: the volume’s scale, a cut on each side level with it, the axial cut under it', () => {
    const p = sliceLayout(size, beside, below, roomy);
    expect([p.side, p.under]).toEqual([1, 1]);
    expect(p.sagittal).toEqual({ x: -(beside + 0.3), y: 0, w: 0.6, h: 0.5 });
    expect(p.coronal).toEqual({ x: beside + 0.5, y: 0, w: 1, h: 0.5 });
    expect(p.axial.x).toBe(0);
    expect(p.axial.w).toBe(1);
    // its top is one label below the volume's base
    expect(p.axial.y + p.axial.h / 2).toBeCloseTo(-below - 0.05);
  });

  it('little room below: the axial cut alone is smaller, and ends at the room’s end', () => {
    const p = sliceLayout(size, beside, below, { ...roomy, down: 0.8 });
    expect(p.under).toBeCloseTo(0.75);
    expect(p.axial.y - p.axial.h / 2).toBeCloseTo(-0.8);
    expect(p.axial.y + p.axial.h / 2).toBeCloseTo(-below - 0.05);
    expect(p.side).toBe(1);
    expect(p.coronal.h).toBe(0.5);
  });

  it('too little room on a side: both side cuts smaller alike, never too small to read', () => {
    const narrow = sliceLayout(size, beside, below, { ...roomy, right: beside + 0.75 });
    expect(narrow.side).toBeCloseTo(0.75);
    expect(narrow.sagittal.w).toBeCloseTo(0.45);
    expect(narrow.under).toBe(1);
    expect(sliceLayout(size, beside, below, { ...roomy, left: beside + 0.3 }).side).toBeCloseTo(
      0.5,
    );
    const none = sliceLayout(size, beside, below, { left: 0, right: 0, down: 0, label: 0 });
    expect([none.side, none.under]).toEqual([0.4, 0.4]);
  });
});
