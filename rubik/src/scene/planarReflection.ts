/**
 * 虚拟桌面的平面反射。
 *
 * 在桌面平面（y = DESKTOP_Y）两侧镜像出第二台相机，并从这台相机将场景渲染到半分辨率的 HDR 目标中。
 * 桌面材质随后用其世界坐标的屏幕空间投影对该目标采样，使魔方（以及房间）看起来倒映在哑光桌面板上。
 * 该渲染通道遵循 three.js 自带的 `Reflector`：
 * 理想平面被用作斜近裁剪面，避免桌面下方的几何体渗入反射。
 *
 * 反射是一个*细微*的附加效果（按 Fresnel 加权），而不是一面镜子：
 * 桌面必须保留足够的漫反射响应，才能让接触阴影依然清晰可辨。在主场景通道之外，
 * strength 为 0，因此直接像素检查和常规的直绘 canvas 路径不受影响。
 */
import * as THREE from 'three';
import type { Desktop } from './desktop.ts';
import type { ShaderPatchTarget } from './screenAo.ts';

export interface ReflectionUniforms {
  map: { value: THREE.Texture };
  matrix: { value: THREE.Matrix4 };
  texelSize: { value: THREE.Vector2 };
  cameraPos: { value: THREE.Vector3 };
  strength: { value: number };
}

function blackTexture(): THREE.Texture {
  const texture = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
  texture.needsUpdate = true;
  return texture;
}

export const reflectionUniforms: ReflectionUniforms = {
  map: { value: blackTexture() },
  matrix: { value: new THREE.Matrix4() },
  texelSize: { value: new THREE.Vector2(1 / 512, 1 / 512) },
  cameraPos: { value: new THREE.Vector3() },
  strength: { value: 0 },
};

const VERTEX_PARS = /* glsl */ `
varying vec3 vReflWorldPos;
`;

const VERTEX_BODY = /* glsl */ `
vReflWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
`;

const FRAGMENT_PARS = /* glsl */ `
uniform sampler2D uReflectionMap;
uniform mat4 uReflectionMatrix;
uniform vec2 uReflectionTexelSize;
uniform vec3 uReflectionCameraPos;
uniform float uReflectionStrength;
varying vec3 vReflWorldPos;
`;

/**
 * 在 `opaque_fragment` 之前将（柔和、略带模糊的）反射加到 `outgoingLight` 上；
 * 此时光照颜色已经最终确定，而 alphaMap 的渐隐尚未由透明混合应用。
 */
const FRAGMENT_BODY = /* glsl */ `
{
	vec4 reflCoord = uReflectionMatrix * vec4( vReflWorldPos, 1.0 );
	vec2 reflUv = clamp( reflCoord.xy / max( reflCoord.w, 0.0001 ), vec2( 0.0 ), vec2( 1.0 ) );
	vec3 reflColor = texture2D( uReflectionMap, reflUv ).rgb * 0.4;
	reflColor += texture2D( uReflectionMap, reflUv + vec2( uReflectionTexelSize.x, 0.0 ) ).rgb * 0.15;
	reflColor += texture2D( uReflectionMap, reflUv - vec2( uReflectionTexelSize.x, 0.0 ) ).rgb * 0.15;
	reflColor += texture2D( uReflectionMap, reflUv + vec2( 0.0, uReflectionTexelSize.y ) ).rgb * 0.15;
	reflColor += texture2D( uReflectionMap, reflUv - vec2( 0.0, uReflectionTexelSize.y ) ).rgb * 0.15;
	vec3 reflView = normalize( uReflectionCameraPos - vReflWorldPos );
	float reflFresnel = pow( 1.0 - clamp( reflView.y, 0.0, 1.0 ), 3.0 );
	outgoingLight += reflColor * uReflectionStrength * ( 0.4 + 0.6 * reflFresnel );
}
`;

/** 将反射采样注入桌面材质。 */
export function injectPlanarReflection(shader: ShaderPatchTarget): void {
  shader.uniforms.uReflectionMap = reflectionUniforms.map;
  shader.uniforms.uReflectionMatrix = reflectionUniforms.matrix;
  shader.uniforms.uReflectionTexelSize = reflectionUniforms.texelSize;
  shader.uniforms.uReflectionCameraPos = reflectionUniforms.cameraPos;
  shader.uniforms.uReflectionStrength = reflectionUniforms.strength;

  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_BODY}`);

  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
    .replace('#include <opaque_fragment>', `${FRAGMENT_BODY}\n#include <opaque_fragment>`);
}

/** 渲染镜像场景，供桌面材质采样。 */
export class PlanarReflection {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly desktop: Desktop;
  private readonly mirrorCamera = new THREE.PerspectiveCamera();
  private readonly target: THREE.WebGLRenderTarget;
  private readonly textureMatrix = new THREE.Matrix4();

  private readonly normal = new THREE.Vector3(0, 1, 0);
  private readonly planePoint: THREE.Vector3;
  private readonly cameraPos = new THREE.Vector3();
  private readonly rotation = new THREE.Matrix4();
  private readonly view = new THREE.Vector3();
  private readonly lookAt = new THREE.Vector3();
  private readonly targetPoint = new THREE.Vector3();
  private readonly plane = new THREE.Plane();
  private readonly clipPlane = new THREE.Vector4();
  private readonly q = new THREE.Vector4();

  private width = 1;
  private height = 1;
  enabled: boolean;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    desktop: Desktop,
    planeY: number,
    enabled: boolean,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.desktop = desktop;
    this.planePoint = new THREE.Vector3(0, planeY, 0);
    this.enabled = enabled;
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      depthBuffer: true,
    });
    this.target.texture.minFilter = THREE.LinearFilter;
    this.target.texture.magFilter = THREE.LinearFilter;
    this.target.texture.generateMipmaps = false;
    reflectionUniforms.map.value = this.target.texture;
  }

  /** `width`/`height` 是主场景目标的像素尺寸；该通道会将其减半。 */
  setSize(sceneWidth: number, sceneHeight: number): void {
    const width = Math.max(1, Math.floor(sceneWidth / 2));
    const height = Math.max(1, Math.floor(sceneHeight / 2));
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.target.setSize(width, height);
    reflectionUniforms.texelSize.value.set(1 / width, 1 / height);
  }

  /** 渲染镜像视图；请在主场景渲染通道之前调用。 */
  render(camera: THREE.PerspectiveCamera): void {
    if (!this.enabled) return;

    camera.updateMatrixWorld();
    camera.getWorldPosition(this.cameraPos);
    this.rotation.extractRotation(camera.matrixWorld);

    // 镜像相机位姿（推导方式与 three 的 Reflector 相同）。
    this.view.subVectors(this.planePoint, this.cameraPos).reflect(this.normal).negate().add(this.planePoint);
    this.lookAt.set(0, 0, -1).applyMatrix4(this.rotation).add(this.cameraPos);
    this.targetPoint.subVectors(this.planePoint, this.lookAt).reflect(this.normal).negate().add(this.planePoint);

    const mirror = this.mirrorCamera;
    mirror.position.copy(this.view);
    mirror.up.set(0, 1, 0).applyMatrix4(this.rotation).reflect(this.normal);
    mirror.lookAt(this.targetPoint);
    mirror.near = camera.near;
    mirror.far = camera.far;
    mirror.updateMatrixWorld();
    mirror.projectionMatrix.copy(camera.projectionMatrix);
    // 对称视锥下这两个值本来就是 0；若为非对称视锥，则通过取反完成镜像。
    mirror.projectionMatrix.elements[8] *= -1;
    mirror.projectionMatrix.elements[12] *= -1;

    // 根据未修改的投影矩阵构建纹理矩阵：
    // 平面上的点在镜像视图中会映射到相同的 NDC 坐标。
    this.textureMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0,
    );
    this.textureMatrix.multiply(mirror.projectionMatrix);
    this.textureMatrix.multiply(mirror.matrixWorldInverse);

    // 在桌面处设置斜近裁剪面（Lengyel），
    // 使桌面下方的物体不会渗入反射。
    this.plane.setFromNormalAndCoplanarPoint(this.normal, this.planePoint);
    this.plane.applyMatrix4(mirror.matrixWorldInverse);
    this.clipPlane.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const projection = mirror.projectionMatrix;
    this.q.x = (Math.sign(this.clipPlane.x) + projection.elements[8]) / projection.elements[0];
    this.q.y = (Math.sign(this.clipPlane.y) + projection.elements[9]) / projection.elements[5];
    this.q.z = -1.0;
    this.q.w = (1.0 + projection.elements[10]) / projection.elements[14];
    this.clipPlane.multiplyScalar(2.0 / this.clipPlane.dot(this.q));
    projection.elements[2] = this.clipPlane.x;
    projection.elements[6] = this.clipPlane.y;
    projection.elements[10] = this.clipPlane.z + 1.0 - 0.003;
    projection.elements[14] = this.clipPlane.w;

    const renderer = this.renderer;
    const surface = this.desktop.surface;
    const wasVisible = surface.visible;
    const previousTarget = renderer.getRenderTarget();
    const previousAutoUpdate = renderer.shadowMap.autoUpdate;

    surface.visible = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.target);
    renderer.state.buffers.depth.setMask(true);
    if (renderer.autoClear === false) renderer.clear();
    renderer.render(this.scene, mirror);
    renderer.setRenderTarget(previousTarget);
    renderer.shadowMap.autoUpdate = previousAutoUpdate;
    surface.visible = wasVisible;

    reflectionUniforms.matrix.value.copy(this.textureMatrix);
    reflectionUniforms.cameraPos.value.copy(this.cameraPos);
  }

  dispose(): void {
    this.target.dispose();
  }
}
