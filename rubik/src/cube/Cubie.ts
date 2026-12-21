import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { FACES, FACE_NORMAL, type CubieState, type Face } from './CubeState.ts';
import { mat4FromMat3 } from './three-bridge.ts';
import { HIGHLIGHT_COLOR, withHighlight, type StickerHighlight } from '../scene/highlight.ts';
import { withBakedAo } from '../scene/bakeAo.ts';
import {
  baseStickerMaterial,
  createBodyMaterial,
  setBakedAoAmount,
  stickerFaceQuaternion,
} from '../scene/materials.ts';

const CUBIE_SIZE = 0.96;
const STICKER_SIZE = 0.8;
const STICKER_DEPTH = 0.06;
const BODY_SURFACE = CUBIE_SIZE / 2;
const STICKER_OFFSET = BODY_SURFACE + STICKER_DEPTH / 2 - 0.02;

const bodyGeometry = new RoundedBoxGeometry(CUBIE_SIZE, CUBIE_SIZE, CUBIE_SIZE, 4, 0.1);
const stickerGeometry = new RoundedBoxGeometry(STICKER_SIZE, STICKER_SIZE, STICKER_DEPTH, 3, 0.02);

const bodyMaterial = createBodyMaterial('cubie-body-ao');

/** 随魔方爆炸展开缩放烘焙好的接缝遮蔽（1 = 拼合状态）。 */
export function setBodyAoAmount(amount: number): void {
  setBakedAoAmount(bodyMaterial, amount);
}

/**
 * 每个贴纸一个材质，以便各自携带独立的高亮程度。
 *
 * 克隆开销很小（几何体和六种基础材质保持共享），而且全部 54 个克隆
 * 只会编译成一个着色器程序；参见 `withHighlight`。
 */
function createStickerMaterial(face: Face): {
  material: THREE.MeshPhysicalMaterial;
  highlight: StickerHighlight;
} {
  const material = baseStickerMaterial(face).clone();
  const highlight = withHighlight(material, STICKER_SIZE / 2, HIGHLIGHT_COLOR);
  return { material, highlight };
}

/** 构建单个小块的视觉对象，并按当前状态设置其位置。 */
export function createCubie(cubie: CubieState): THREE.Group {
  const group = new THREE.Group();
  group.name = `cubie:${cubie.home.join(',')}`;

  // 每个小块克隆一份主体几何体，用于携带该块自身烘焙的 AO。
  const body = new THREE.Mesh(withBakedAo(bodyGeometry, cubie.home), bodyMaterial);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  for (const face of FACES) {
    const normal = FACE_NORMAL[face];
    // 只有当该小块在初始槽位中接触这一面时，才存在对应的贴纸。
    if (normal[0] * cubie.home[0] + normal[1] * cubie.home[1] + normal[2] * cubie.home[2] !== 1) continue;

    const { material, highlight } = createStickerMaterial(face);
    const sticker = new THREE.Mesh(stickerGeometry, material);
    sticker.position.set(normal[0] * STICKER_OFFSET, normal[1] * STICKER_OFFSET, normal[2] * STICKER_OFFSET);
    sticker.quaternion.copy(stickerFaceQuaternion(face));
    sticker.receiveShadow = true;
    // 拾取需要贴纸在小块自身坐标系下的朝外方向。
    sticker.userData.localNormal = normal;
    // 视图会逐贴纸缓动该值；参见 `CubeView.update`。
    sticker.userData.highlight = highlight;
    group.add(sticker);
  }

  group.position.set(cubie.pos[0], cubie.pos[1], cubie.pos[2]);
  group.quaternion.setFromRotationMatrix(mat4FromMat3(cubie.rot));
  return group;
}
