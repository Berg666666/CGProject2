/**
 * 逐项拆解画面的调试渲染模式。
 *
 * 每个选项都精确移除着色模型中的一个组成部分，因此这四张截图合起来看
 * 是对渲染方程的分解，而不是四个互不相关的调整：
 *
 *   direct      仅三盏方向光           -> sum f_r * L_d * cos
 *   ibl         仅 PMREM 环境          -> 球面积分
 *   no-shadow   灯光不变，关闭阴影贴图 -> 仅接触阴影
 *   normals     仅几何体               -> 26 个小块的朝向
 *
 * `no-post` 保留完整光照模型，但绕过整个后处理链
 * （AO / bloom / FXAA / 平面反射），展示同一帧在没有后处理呈现时的样子。
 */
import * as THREE from 'three';
import type { LightingRig } from './lighting.ts';

export type InspectMode = 'normal' | 'direct' | 'ibl' | 'no-shadow' | 'normals' | 'no-post';

export interface Inspector {
  apply(mode: InspectMode): void;
  readonly mode: InspectMode;
}

export function createInspector(
  scene: THREE.Scene,
  rig: LightingRig,
  /** 魔方所在的桌面；在普通视图模式下隐藏。 */
  desktop: THREE.Object3D,
): Inspector {
  const normalMaterial = new THREE.MeshNormalMaterial();

  // 启动时应用配置了什么，就恢复成什么。
  const base = {
    key: rig.keyLight.visible,
    rim: rig.rimLight.visible,
    bounce: rig.bounce.visible,
    ambient: rig.ambient.visible,
    castShadow: rig.keyLight.castShadow,
    environment: scene.environment,
  };

  let current: InspectMode = 'normal';

  const apply = (mode: InspectMode): void => {
    current = mode;

    scene.overrideMaterial = null;
    rig.keyLight.visible = base.key;
    rig.rimLight.visible = base.rim;
    rig.bounce.visible = base.bounce;
    rig.ambient.visible = base.ambient;
    rig.keyLight.castShadow = base.castShadow;
    scene.environment = base.environment;
    desktop.visible = true;

    switch (mode) {
      case 'direct':
        scene.environment = null;
        rig.ambient.visible = false;
        break;
      case 'ibl':
        rig.keyLight.visible = false;
        rig.rimLight.visible = false;
        rig.bounce.visible = false;
        rig.ambient.visible = false;
        break;
      case 'no-shadow':
        rig.keyLight.castShadow = false;
        break;
      case 'normals':
        scene.overrideMaterial = normalMaterial;
        desktop.visible = false;
        break;
      default:
        break;
    }
  };

  return {
    apply,
    get mode() {
      return current;
    },
  };
}
