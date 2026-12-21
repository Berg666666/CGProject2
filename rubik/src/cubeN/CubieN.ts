/**
 * N x N 魔方的视觉小块：圆角塑料主体，每个外露面各有一张圆角贴纸。
 * 复用共享的 PBR 材质与悬停高亮着色器。
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { FACE_NORMAL, faceOfNormal, type Face } from '../cube/CubeState.ts';
import { mat4FromMat3 } from '../cube/three-bridge.ts';
import { withBakedAo } from '../scene/bakeAo.ts';
import { HIGHLIGHT_COLOR, withHighlight, type StickerHighlight } from '../scene/highlight.ts';
import {
  baseStickerMaterial,
  createBodyMaterial,
  setBakedAoAmount,
  stickerFaceQuaternion,
} from '../scene/materials.ts';
import { homeNormalsN, type CubieStateN } from './CubeNState.ts';
import { createAoFieldN, type AoFieldN } from './aoFieldN.ts';

/** 整个魔方在视图单位下的半边长，与 3x3 模型一致。 */
const VIEW_HALF = 1.48;
/** 相邻小块中心在视图单位下的间距。 */
export function pitchForN(n: number): number {
  return (2 * VIEW_HALF) / (n - 1 + 0.96);
}

interface GeometryCache {
  pitch: number;
  body: RoundedBoxGeometry;
  sticker: RoundedBoxGeometry;
  cubieHalf: number;
  stickerOffset: number;
  ao: AoFieldN;
  bodyMaterial: THREE.MeshPhysicalMaterial;
}

const caches = new Map<number, GeometryCache>();

function cacheFor(n: number): GeometryCache {
  let cache = caches.get(n);
  if (!cache) {
    const pitch = pitchForN(n);
    const cubieSize = 0.96 * pitch;
    cache = {
      pitch,
      body: new RoundedBoxGeometry(cubieSize, cubieSize, cubieSize, 4, 0.1 * pitch),
      sticker: new RoundedBoxGeometry(0.8 * pitch, 0.8 * pitch, 0.06 * pitch, 3, 0.02 * pitch),
      cubieHalf: cubieSize / 2,
      stickerOffset: 0.49 * pitch,
      ao: createAoFieldN(n),
      bodyMaterial: createBodyMaterial(`cubieN-body-ao-${n}`),
    };
    caches.set(n, cache);
  }
  return cache;
}

/** 随魔方爆炸展开缩放烘焙好的接缝遮蔽（1 = 拼合状态）。 */
export function setBodyAoAmountN(n: number, amount: number): void {
  setBakedAoAmount(cacheFor(n).bodyMaterial, amount);
}

/** 将小块的逻辑坐标转换到视图空间。 */
export function viewPositionN(
  pos: readonly [number, number, number],
  n: number,
  explode = 0,
): THREE.Vector3 {
  const scale = (pitchForN(n) / 2) * (1 + explode * 0.55);
  return new THREE.Vector3(pos[0] * scale, pos[1] * scale, pos[2] * scale);
}

/** 单个小块主体在视图单位下的半边长。 */
export function cubieHalfForN(n: number): number {
  return cacheFor(n).cubieHalf;
}

/** 贴纸外表面到小块中心的距离（视图单位）。 */
export function stickerSurfaceForN(n: number): number {
  const cache = cacheFor(n);
  return cache.stickerOffset + 0.03 * cache.pitch;
}

function createStickerMaterial(
  n: number,
  face: Face,
): {
  material: THREE.MeshPhysicalMaterial;
  highlight: StickerHighlight;
} {
  const material = baseStickerMaterial(face).clone();
  const highlight = withHighlight(material, 0.4 * pitchForN(n), HIGHLIGHT_COLOR);
  return { material, highlight };
}

export function createCubieN(n: number, cubie: CubieStateN): THREE.Group {
  const cache = cacheFor(n);
  const pitch = cache.pitch;
  const group = new THREE.Group();
  group.name = `cubie${n}:${cubie.home.join(',')}`;

  const body = new THREE.Mesh(
    withBakedAo(cache.body, cubie.home, (home, local, normal) =>
      cache.ao.aoAt(home, local, normal, pitch),
    ),
    cache.bodyMaterial,
  );
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  for (const normal of homeNormalsN(cubie.home, n)) {
    const face = faceOfNormal(normal);
    if (!(face in FACE_NORMAL)) continue;
    const { material, highlight } = createStickerMaterial(n, face);
    const sticker = new THREE.Mesh(cache.sticker, material);
    sticker.position.set(
      normal[0] * cache.stickerOffset,
      normal[1] * cache.stickerOffset,
      normal[2] * cache.stickerOffset,
    );
    sticker.quaternion.copy(stickerFaceQuaternion(face));
    sticker.receiveShadow = true;
    sticker.userData.localNormal = normal;
    sticker.userData.highlight = highlight;
    group.add(sticker);
  }

  group.position.copy(viewPositionN(cubie.pos, n));
  group.quaternion.setFromRotationMatrix(mat4FromMat3(cubie.rot));
  return group;
}
