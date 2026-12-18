/**
 * Planar reflection for the virtual desktop.
 *
 * A second camera is mirrored across the desk plane (y = DESKTOP_Y) and the
 * scene is rendered from it into a half-resolution HDR target. The desk
 * material then samples that target with the screen-space projection of its
 * world position, so the cube (and the room) appear reflected in the matte
 * slab. The pass follows three.js' own `Reflector`: the ideal plane is used as
 * an oblique near plane so geometry underneath the desk cannot leak into the
 * reflection.
 *
 * The reflection is a *subtle* addition (Fresnel-weighted) rather than a
 * mirror: the desk has to keep enough diffuse response for the contact shadow
 * to remain readable. Strength is 0 outside the main scene pass, so direct
 * pixel checks and the normal direct-to-canvas path stay unaffected.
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
 * Adds the (soft, slightly blurred) reflection to `outgoingLight` just before
 * `opaque_fragment`, where the lit colour is final and before the alphaMap
 * fade is applied by the transparent blend.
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

/** Injects the reflection sampling into the desktop material. */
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

/** Renders the mirrored scene for the desk material to sample. */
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

  /** `width`/`height` are the main scene target's pixel size; the pass halves them. */
  setSize(sceneWidth: number, sceneHeight: number): void {
    const width = Math.max(1, Math.floor(sceneWidth / 2));
    const height = Math.max(1, Math.floor(sceneHeight / 2));
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.target.setSize(width, height);
    reflectionUniforms.texelSize.value.set(1 / width, 1 / height);
  }

  /** Renders the mirrored view; call before the main scene pass. */
  render(camera: THREE.PerspectiveCamera): void {
    if (!this.enabled) return;

    camera.updateMatrixWorld();
    camera.getWorldPosition(this.cameraPos);
    this.rotation.extractRotation(camera.matrixWorld);

    // Mirror camera pose (same derivation as three's Reflector).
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
    // Symmetric frustum: these are zero anyway; mirror them for asymmetric ones.
    mirror.projectionMatrix.elements[8] *= -1;
    mirror.projectionMatrix.elements[12] *= -1;

    // Texture matrix from the unmodified projection: plane points map to the
    // same NDC in the mirrored view.
    this.textureMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0,
    );
    this.textureMatrix.multiply(mirror.projectionMatrix);
    this.textureMatrix.multiply(mirror.matrixWorldInverse);

    // Oblique near plane at the desk (Lengyel) so nothing under the desk
    // leaks into the reflection.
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
