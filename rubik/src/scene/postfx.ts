/**
 * Post-processing chain: screen-space ambient occlusion + bloom + FXAA.
 *
 * The scene is rendered once into a half-float HDR target (linear, no tone
 * mapping); every later pass works in that linear HDR space and the final
 * composite applies ACES tone mapping and the sRGB transfer function, matching
 * what three.js' own output path does when post-processing is off.
 *
 * Pass order for a normal frame:
 *
 *   1. planar reflection (desktop only, optional; half-res HDR target)
 *   2. AO prepass (half-res view-space normals + depth, measured by the
 *      normal material override) → half-res AO → depth-aware blur
 *   3. main scene pass into the HDR target; materials sample the AO texture in
 *      their indirect-light terms (`screenAo.ts`) and the desktop samples its
 *      reflection (`planarReflection.ts`)
 *   4. bloom: bright pass at 1/4 res → separable blur → two mip levels
 *   5. composite: scene × exposure + bloom → ACES → sRGB
 *   6. FXAA (edge-directed anti-aliasing on the LDR result)
 *
 * `?post=off` disables the whole chain and restores the direct-to-canvas path;
 * `?post=ao,bloom` selects a subset for A/B screenshots. Under `?check` the
 * pixel-level checks can render single frames through this class into a small
 * target (forced size) and compare each effect against itself switched off.
 */
import * as THREE from 'three';
import { PlanarReflection, reflectionUniforms } from './planarReflection.ts';
import { resetScreenAo, screenAoUniforms } from './screenAo.ts';

export interface PostToggles {
  ao: boolean;
  bloom: boolean;
  fxaa: boolean;
  reflection: boolean;
}

export interface PostSettings extends PostToggles {
  enabled: boolean;
  aoStrength: number;
  bloomStrength: number;
  reflectionStrength: number;
}

export interface PostRenderOverrides {
  ao?: boolean;
  bloom?: boolean;
  fxaa?: boolean;
  reflection?: boolean;
  aoStrength?: number;
  bloomStrength?: number;
  reflectionStrength?: number;
}

export interface PostRenderOptions {
  /** Render the final image into this target instead of the canvas (checks). */
  outputTarget?: THREE.WebGLRenderTarget | null;
  /** Per-call toggle/strength overrides, never written back to `settings`. */
  overrides?: PostRenderOverrides;
}

export type SceneDraw = (
  renderer: THREE.WebGLRenderer,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
) => void;

const DEFAULT_AO_STRENGTH = 0.9;
const DEFAULT_BLOOM_STRENGTH = 0.55;
const DEFAULT_REFLECTION_STRENGTH = 0.42;
const BLOOM_THRESHOLD = 0.85;
const BLOOM_KNEE = 0.45;

/**
 * Reads `?post=off` or `?post=ao,bloom,fxaa,reflection` (any subset).
 * Unknown values fall back to the default (everything on).
 */
export function parsePostSettings(search: string): PostSettings {
  const params = new URLSearchParams(search);
  const raw = params.get('post');
  const settings: PostSettings = {
    enabled: true,
    ao: true,
    bloom: true,
    fxaa: true,
    reflection: true,
    aoStrength: DEFAULT_AO_STRENGTH,
    bloomStrength: DEFAULT_BLOOM_STRENGTH,
    reflectionStrength: DEFAULT_REFLECTION_STRENGTH,
  };
  if (raw === null) return settings;

  const value = raw.trim().toLowerCase();
  if (value === 'off' || value === 'none' || value === '0') {
    settings.enabled = false;
    return settings;
  }
  if (value === '' || value === 'full' || value === 'on' || value === '1') return settings;

  const list = value.split(',').map((item) => item.trim()).filter(Boolean);
  const allowed = new Set(['ao', 'bloom', 'fxaa', 'reflection']);
  if (list.length === 0 || !list.every((item) => allowed.has(item))) return settings;

  settings.ao = list.includes('ao');
  settings.bloom = list.includes('bloom');
  settings.fxaa = list.includes('fxaa');
  settings.reflection = list.includes('reflection');
  return settings;
}

const QUAD_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`;

const AO_FRAGMENT = /* glsl */ `
uniform sampler2D tNormal;
uniform sampler2D tDepth;
uniform mat4 uProjection;
uniform mat4 uInvProjection;
uniform float uRadius;
uniform float uBias;
uniform float uIntensity;
varying vec2 vUv;

const int AO_SAMPLES = 12;

vec3 viewPosition( vec2 uv, float depth ) {
	vec4 clip = vec4( uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0 );
	vec4 view = uInvProjection * clip;
	return view.xyz / view.w;
}

float ign( vec2 p ) {
	return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) );
}

void main() {
	float depth = texture2D( tDepth, vUv ).x;
	if ( depth >= 0.99999 ) { gl_FragColor = vec4( 1.0 ); return; }

	vec3 n = texture2D( tNormal, vUv ).rgb * 2.0 - 1.0;
	if ( dot( n, n ) < 0.0001 ) { gl_FragColor = vec4( 1.0 ); return; }
	n = normalize( n );

	vec3 p = viewPosition( vUv, depth );
	vec3 up = abs( n.z ) < 0.999 ? vec3( 0.0, 0.0, 1.0 ) : vec3( 1.0, 0.0, 0.0 );
	vec3 tangent = normalize( cross( up, n ) );
	vec3 bitangent = cross( n, tangent );

	float phi = ign( gl_FragCoord.xy ) * 6.283185307179586;
	float occlusion = 0.0;

	for ( int i = 0; i < AO_SAMPLES; i ++ ) {
		float fi = float( i );
		float r = sqrt( ( fi + 0.5 ) / float( AO_SAMPLES ) );
		float theta = phi + fi * 2.399963229728653;
		vec2 disk = vec2( cos( theta ), sin( theta ) ) * r;
		float z = sqrt( max( 0.0, 1.0 - dot( disk, disk ) ) );
		vec3 dir = tangent * disk.x + bitangent * disk.y + n * z;
		float scale = mix( 0.15, 1.0, r );
		vec3 samplePos = p + dir * uRadius * scale;

		vec4 clip = uProjection * vec4( samplePos, 1.0 );
		if ( clip.w <= 0.0001 ) continue;
		vec2 suv = clip.xy / clip.w * 0.5 + 0.5;
		if ( suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0 ) continue;

		float sd = texture2D( tDepth, suv ).x;
		if ( sd >= 0.99999 ) continue;
		float sampleZ = viewPosition( suv, sd ).z;
		float diff = sampleZ - samplePos.z;
		float range = smoothstep( 0.0, 1.0, uRadius / max( abs( p.z - sampleZ ), 0.0001 ) );
		occlusion += step( uBias, diff ) * range;
	}

	float ao = 1.0 - occlusion / float( AO_SAMPLES );
	ao = pow( clamp( ao, 0.0, 1.0 ), uIntensity );
	gl_FragColor = vec4( vec3( ao ), 1.0 );
}
`;

const AO_BLUR_FRAGMENT = /* glsl */ `
uniform sampler2D tAo;
uniform sampler2D tDepth;
uniform mat4 uInvProjection;
uniform vec2 uTexelSize;
varying vec2 vUv;

float viewZ( vec2 uv ) {
	float d = texture2D( tDepth, uv ).x;
	vec4 clip = vec4( uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0 );
	vec4 view = uInvProjection * clip;
	return view.z / view.w;
}

void main() {
	float centerZ = viewZ( vUv );
	float sum = 0.0;
	float weightSum = 0.0;
	for ( int y = -1; y <= 1; y ++ ) {
		for ( int x = -1; x <= 1; x ++ ) {
			vec2 uv = vUv + vec2( float( x ), float( y ) ) * uTexelSize;
			float w = ( x == 0 ? 2.0 : 1.0 ) * ( y == 0 ? 2.0 : 1.0 );
			w *= exp( - abs( viewZ( uv ) - centerZ ) * 6.0 );
			sum += texture2D( tAo, uv ).r * w;
			weightSum += w;
		}
	}
	float ao = sum / max( weightSum, 0.0001 );
	gl_FragColor = vec4( vec3( ao ), 1.0 );
}
`;

const BRIGHT_FRAGMENT = /* glsl */ `
uniform sampler2D tScene;
uniform vec2 uTexel;
uniform float uExposure;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;

void main() {
	vec3 c = texture2D( tScene, vUv + uTexel * vec2( -0.5, -0.5 ) ).rgb;
	c += texture2D( tScene, vUv + uTexel * vec2( 0.5, -0.5 ) ).rgb;
	c += texture2D( tScene, vUv + uTexel * vec2( -0.5, 0.5 ) ).rgb;
	c += texture2D( tScene, vUv + uTexel * vec2( 0.5, 0.5 ) ).rgb;
	c *= 0.25 * uExposure;
	float luma = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
	float weight = smoothstep( uThreshold, uThreshold + uKnee + 0.0001, luma );
	gl_FragColor = vec4( c * weight, 1.0 );
}
`;

const BLUR_FRAGMENT = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 uDirection;
varying vec2 vUv;

void main() {
	vec3 sum = texture2D( tInput, vUv ).rgb * 0.227027;
	sum += ( texture2D( tInput, vUv + uDirection * 1.384615 ).rgb + texture2D( tInput, vUv - uDirection * 1.384615 ).rgb ) * 0.316216;
	sum += ( texture2D( tInput, vUv + uDirection * 3.230769 ).rgb + texture2D( tInput, vUv - uDirection * 3.230769 ).rgb ) * 0.070270;
	gl_FragColor = vec4( sum, 1.0 );
}
`;

const DOWNSAMPLE_FRAGMENT = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 uTexel;
varying vec2 vUv;

void main() {
	vec3 c = texture2D( tInput, vUv + uTexel * vec2( -0.5, -0.5 ) ).rgb;
	c += texture2D( tInput, vUv + uTexel * vec2( 0.5, -0.5 ) ).rgb;
	c += texture2D( tInput, vUv + uTexel * vec2( -0.5, 0.5 ) ).rgb;
	c += texture2D( tInput, vUv + uTexel * vec2( 0.5, 0.5 ) ).rgb;
	gl_FragColor = vec4( c * 0.25, 1.0 );
}
`;

const COMPOSITE_FRAGMENT = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tSceneDepth;
uniform sampler2D tBackground;
uniform mat3 uBackgroundMatrix;
uniform float uBackgroundIntensity;
uniform float uHasBackground;
uniform sampler2D tBloomA;
uniform sampler2D tBloomB;
uniform float uExposure;
uniform float uBloomStrength;
varying vec2 vUv;

// Same ACES filmic mapping as three.js' tonemapping_pars_fragment so the
// post-processed image matches the direct-to-canvas path (exposure is folded
// into the inputs before this call).
const mat3 ACESInputMat = mat3(
	vec3( 0.59719, 0.07600, 0.02840 ),
	vec3( 0.35458, 0.90834, 0.13383 ),
	vec3( 0.04823, 0.01566, 0.83777 )
);
const mat3 ACESOutputMat = mat3(
	vec3( 1.60475, -0.10208, -0.00327 ),
	vec3( -0.53108, 1.10813, -0.07276 ),
	vec3( -0.07367, -0.00605, 1.07602 )
);

vec3 RRTAndODTFit( vec3 v ) {
	vec3 a = v * ( v + 0.0245786 ) - 0.000090537;
	vec3 b = v * ( 0.983729 * v + 0.4329510 ) + 0.238081;
	return a / b;
}

vec3 acesToneMap( vec3 color ) {
	color *= 1.0 / 0.6;
	color = ACESInputMat * color;
	color = RRTAndODTFit( color );
	color = ACESOutputMat * color;
	return clamp( color, 0.0, 1.0 );
}

vec3 linearToSRGB( vec3 c ) {
	vec3 hi = pow( c, vec3( 1.0 / 2.4 ) ) * 1.055 - 0.055;
	vec3 lo = c * 12.92;
	return mix( lo, hi, step( vec3( 0.0031308 ), c ) );
}

void main() {
	vec4 scene = texture2D( tScene, vUv );
	vec3 background;
	float coverage;

	if ( uHasBackground > 0.5 ) {
		// The studio backdrop is an sRGB canvas texture drawn by three as a
		// tone-mapping-exempt background. It is rendered here instead of into
		// the scene target, so the backdrop stays out of ACES even where a
		// translucent surface (the desk's fading alphaMap) covers it.
		vec2 bgUv = ( uBackgroundMatrix * vec3( vUv, 1.0 ) ).xy;
		background = linearToSRGB( texture2D( tBackground, bgUv ).rgb * uBackgroundIntensity );
		coverage = clamp( scene.a, 0.0, 1.0 );
	} else {
		// Fallback for non-texture backgrounds (none/Color), which three clears
		// into the scene target directly: detect them by the far depth value.
		background = linearToSRGB( scene.rgb );
		if ( texture2D( tSceneDepth, vUv ).x >= 0.99999 ) {
			gl_FragColor = vec4( background, 1.0 );
			return;
		}
		coverage = 1.0;
	}

	if ( coverage < 0.0001 ) {
		gl_FragColor = vec4( background, 1.0 );
		return;
	}

	// Transparent surfaces over the transparent clear are premultiplied by
	// their coverage; undo that before tone mapping and blend the mapped
	// colour over the backdrop in sRGB, matching the direct-to-canvas path
	// (where tone mapping happens per surface before blending).
	vec3 bloom = texture2D( tBloomA, vUv ).rgb + texture2D( tBloomB, vUv ).rgb * 0.75;
	vec3 color = ( scene.rgb * uExposure + bloom * uBloomStrength ) / coverage;
	vec3 mapped = linearToSRGB( acesToneMap( color ) );
	gl_FragColor = vec4( mix( background, mapped, coverage ), 1.0 );
}
`;

const FXAA_FRAGMENT = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uTexelSize;
varying vec2 vUv;

float fxaaLuma( vec3 c ) {
	return dot( c, vec3( 0.299, 0.587, 0.114 ) );
}

void main() {
	vec3 rgbM = texture2D( tDiffuse, vUv ).rgb;
	float lumaM = fxaaLuma( rgbM );
	float lumaNW = fxaaLuma( texture2D( tDiffuse, vUv + vec2( -1.0, -1.0 ) * uTexelSize ).rgb );
	float lumaNE = fxaaLuma( texture2D( tDiffuse, vUv + vec2( 1.0, -1.0 ) * uTexelSize ).rgb );
	float lumaSW = fxaaLuma( texture2D( tDiffuse, vUv + vec2( -1.0, 1.0 ) * uTexelSize ).rgb );
	float lumaSE = fxaaLuma( texture2D( tDiffuse, vUv + vec2( 1.0, 1.0 ) * uTexelSize ).rgb );

	float lumaMin = min( lumaM, min( min( lumaNW, lumaNE ), min( lumaSW, lumaSE ) ) );
	float lumaMax = max( lumaM, max( max( lumaNW, lumaNE ), max( lumaSW, lumaSE ) ) );

	vec2 dir;
	dir.x = -( ( lumaNW + lumaNE ) - ( lumaSW + lumaSE ) );
	dir.y = ( ( lumaNW + lumaSW ) - ( lumaNE + lumaSE ) );

	float dirReduce = max( ( lumaNW + lumaNE + lumaSW + lumaSE ) * ( 0.25 * 0.125 ), 0.0078125 );
	float rcpDirMin = 1.0 / ( min( abs( dir.x ), abs( dir.y ) ) + dirReduce );
	dir = min( vec2( 8.0 ), max( vec2( -8.0 ), dir * rcpDirMin ) ) * uTexelSize;

	vec3 rgbA = 0.5 * (
		texture2D( tDiffuse, vUv + dir * ( 1.0 / 3.0 - 0.5 ) ).rgb +
		texture2D( tDiffuse, vUv + dir * ( 2.0 / 3.0 - 0.5 ) ).rgb
	);
	vec3 rgbB = rgbA * 0.5 + 0.25 * (
		texture2D( tDiffuse, vUv + dir * -0.5 ).rgb +
		texture2D( tDiffuse, vUv + dir * 0.5 ).rgb
	);

	float lumaB = fxaaLuma( rgbB );
	if ( lumaB < lumaMin || lumaB > lumaMax ) {
		gl_FragColor = vec4( rgbA, 1.0 );
	} else {
		gl_FragColor = vec4( rgbB, 1.0 );
	}
}
`;

function blackTexture(): THREE.Texture {
  const texture = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
  texture.needsUpdate = true;
  return texture;
}

function passMaterial(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: QUAD_VERTEX,
    fragmentShader,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    toneMapped: false,
  });
}

export class PostFx {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly reflection: PlanarReflection;
  readonly settings: PostSettings;

  private bypass = false;
  private forcedSize: { width: number; height: number } | null = null;
  private width = 1;
  private height = 1;
  private readonly sizeVec = new THREE.Vector2();
  private readonly blackTexture = blackTexture();

  private sceneTarget!: THREE.WebGLRenderTarget;
  private aoNormalTarget!: THREE.WebGLRenderTarget;
  private aoTarget!: THREE.WebGLRenderTarget;
  private aoBlurTarget!: THREE.WebGLRenderTarget;
  private bloomA: THREE.WebGLRenderTarget[] = [];
  private bloomB: THREE.WebGLRenderTarget[] = [];
  private ldrTarget!: THREE.WebGLRenderTarget;

  private readonly quadScene = new THREE.Scene();
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quadMesh: THREE.Mesh;

  private readonly normalMaterial = new THREE.MeshNormalMaterial();
  private readonly inverseProjection = new THREE.Matrix4();

  private readonly aoUniforms: Record<string, THREE.IUniform>;
  private readonly aoMaterial: THREE.ShaderMaterial;
  private readonly aoBlurUniforms: Record<string, THREE.IUniform>;
  private readonly aoBlurMaterial: THREE.ShaderMaterial;
  private readonly brightUniforms: Record<string, THREE.IUniform>;
  private readonly brightMaterial: THREE.ShaderMaterial;
  private readonly blurUniforms: Record<string, THREE.IUniform>;
  private readonly blurMaterial: THREE.ShaderMaterial;
  private readonly downsampleUniforms: Record<string, THREE.IUniform>;
  private readonly downsampleMaterial: THREE.ShaderMaterial;
  private readonly compositeUniforms: Record<string, THREE.IUniform>;
  private readonly compositeMaterial: THREE.ShaderMaterial;
  private readonly fxaaUniforms: Record<string, THREE.IUniform>;
  private readonly fxaaMaterial: THREE.ShaderMaterial;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    reflection: PlanarReflection,
    settings: PostSettings,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.reflection = reflection;
    this.settings = { ...settings };

    this.aoUniforms = {
      tNormal: { value: null },
      tDepth: { value: null },
      uProjection: { value: new THREE.Matrix4() },
      uInvProjection: { value: new THREE.Matrix4() },
      uRadius: { value: 0.35 },
      uBias: { value: 0.02 },
      uIntensity: { value: 1.15 },
    };
    this.aoMaterial = passMaterial(AO_FRAGMENT, this.aoUniforms);

    this.aoBlurUniforms = {
      tAo: { value: null },
      tDepth: { value: null },
      uInvProjection: { value: new THREE.Matrix4() },
      uTexelSize: { value: new THREE.Vector2() },
    };
    this.aoBlurMaterial = passMaterial(AO_BLUR_FRAGMENT, this.aoBlurUniforms);

    this.brightUniforms = {
      tScene: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uExposure: { value: 1 },
      uThreshold: { value: BLOOM_THRESHOLD },
      uKnee: { value: BLOOM_KNEE },
    };
    this.brightMaterial = passMaterial(BRIGHT_FRAGMENT, this.brightUniforms);

    this.blurUniforms = {
      tInput: { value: null },
      uDirection: { value: new THREE.Vector2() },
    };
    this.blurMaterial = passMaterial(BLUR_FRAGMENT, this.blurUniforms);

    this.downsampleUniforms = {
      tInput: { value: null },
      uTexel: { value: new THREE.Vector2() },
    };
    this.downsampleMaterial = passMaterial(DOWNSAMPLE_FRAGMENT, this.downsampleUniforms);

    this.compositeUniforms = {
      tScene: { value: null },
      tSceneDepth: { value: null },
      tBackground: { value: this.blackTexture },
      uBackgroundMatrix: { value: new THREE.Matrix3() },
      uBackgroundIntensity: { value: 1 },
      uHasBackground: { value: 0 },
      tBloomA: { value: this.blackTexture },
      tBloomB: { value: this.blackTexture },
      uExposure: { value: 1 },
      uBloomStrength: { value: 0 },
    };
    this.compositeMaterial = passMaterial(COMPOSITE_FRAGMENT, this.compositeUniforms);

    this.fxaaUniforms = {
      tDiffuse: { value: null },
      uTexelSize: { value: new THREE.Vector2() },
    };
    this.fxaaMaterial = passMaterial(FXAA_FRAGMENT, this.fxaaUniforms);

    this.quadMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.compositeMaterial);
    this.quadMesh.frustumCulled = false;
    this.quadScene.add(this.quadMesh);

    const size = renderer.getDrawingBufferSize(this.sizeVec);
    this.createTargets(Math.max(1, Math.floor(size.x)), Math.max(1, Math.floor(size.y)));
  }

  /** Inspector decomposition modes bypass the chain so terms stay exact. */
  setBypass(value: boolean): void {
    this.bypass = value;
  }

  get postEnabled(): boolean {
    return this.settings.enabled;
  }

  /**
   * Quality relief: shed the most expensive effects before lowering the
   * renderer's pixel ratio. Returns false once nothing is left to turn off.
   */
  relieve(): boolean {
    if (!this.settings.enabled) return false;
    if (this.settings.bloom) {
      this.settings.bloom = false;
      return true;
    }
    if (this.settings.ao) {
      this.settings.ao = false;
      return true;
    }
    if (this.settings.reflection) {
      this.settings.reflection = false;
      return true;
    }
    return false;
  }

  /** Forces a target size regardless of the canvas (used by pixel checks). */
  setForcedSize(width: number | null, height: number | null): void {
    this.forcedSize = width !== null && height !== null ? { width, height } : null;
    this.syncSize();
  }

  /** Matches the internal targets to the drawing buffer (cheap when unchanged). */
  syncSize(): void {
    let width: number;
    let height: number;
    if (this.forcedSize) {
      width = this.forcedSize.width;
      height = this.forcedSize.height;
    } else {
      this.renderer.getDrawingBufferSize(this.sizeVec);
      width = this.sizeVec.x;
      height = this.sizeVec.y;
    }
    width = Math.max(1, Math.floor(width));
    height = Math.max(1, Math.floor(height));
    if (width === this.width && height === this.height) return;
    this.createTargets(width, height);
  }

  render(
    camera: THREE.PerspectiveCamera,
    drawScene: SceneDraw,
    options: PostRenderOptions = {},
  ): void {
    const renderer = this.renderer;
    const overrides = options.overrides ?? {};
    const toggles: PostToggles = {
      ao: overrides.ao ?? this.settings.ao,
      bloom: overrides.bloom ?? this.settings.bloom,
      fxaa: overrides.fxaa ?? this.settings.fxaa,
      reflection: (overrides.reflection ?? this.settings.reflection) && this.reflection.enabled,
    };
    const aoStrength = overrides.aoStrength ?? this.settings.aoStrength;
    const bloomStrength = overrides.bloomStrength ?? this.settings.bloomStrength;
    const reflectionStrength = overrides.reflectionStrength ?? this.settings.reflectionStrength;

    // The chain is bypassed only by `?post=off` or decomposition modes. A frame
    // with every optional effect toggled off still goes through the composite
    // (ACES + sRGB), which is the correct baseline for A/B pixel checks.
    const active = this.settings.enabled && !this.bypass;
    const output = options.outputTarget ?? null;

    if (!active) {
      screenAoUniforms.strength.value = 0;
      reflectionUniforms.strength.value = 0;
      renderer.setScissorTest(false);
      renderer.setRenderTarget(output);
      if (output) drawScene(renderer, camera, output.width, output.height);
      else drawScene(renderer, camera, renderer.domElement.clientWidth, renderer.domElement.clientHeight);
      renderer.setRenderTarget(null);
      return;
    }

    this.syncSize();
    const sceneWidth = this.width;
    const sceneHeight = this.height;

    // Direct renders done outside this call (pixel checks) must see the
    // screen-space effects switched off.
    screenAoUniforms.strength.value = 0;
    reflectionUniforms.strength.value = 0;
    renderer.setScissorTest(false);

    const aoActive = toggles.ao && aoStrength > 0.001;
    const reflectionActive = toggles.reflection && reflectionStrength > 0.001 && this.reflection.enabled;

    if (reflectionActive) {
      this.reflection.setSize(sceneWidth, sceneHeight);
      this.reflection.render(camera);
    }
    if (aoActive) this.renderAo(camera);

    screenAoUniforms.size.value.set(sceneWidth, sceneHeight);
    screenAoUniforms.strength.value = aoActive ? aoStrength : 0;
    reflectionUniforms.strength.value = reflectionActive ? reflectionStrength : 0;

    // A plain 2D backdrop texture is taken out of the scene pass: the scene
    // target is cleared to transparent black instead, letting the composite
    // keep the backdrop out of ACES and separate it from translucent surfaces
    // by their coverage (see the composite shader).
    const savedBackground = this.scene.background;
    const savedClearAlpha = renderer.getClearAlpha();
    const backdrop =
      savedBackground instanceof THREE.Texture && savedBackground.mapping === THREE.UVMapping
        ? savedBackground
        : null;
    if (backdrop) {
      if (backdrop.matrixAutoUpdate) backdrop.updateMatrix();
      this.compositeUniforms.tBackground.value = backdrop;
      this.compositeUniforms.uBackgroundMatrix.value.copy(backdrop.matrix);
      this.compositeUniforms.uBackgroundIntensity.value = this.scene.backgroundIntensity;
      this.compositeUniforms.uHasBackground.value = 1;
      this.scene.background = null;
      renderer.setClearAlpha(0);
    } else {
      this.compositeUniforms.uHasBackground.value = 0;
    }
    renderer.setRenderTarget(this.sceneTarget);
    try {
      drawScene(renderer, camera, sceneWidth, sceneHeight);
    } finally {
      this.scene.background = savedBackground;
      renderer.setClearAlpha(savedClearAlpha);
      screenAoUniforms.strength.value = 0;
      reflectionUniforms.strength.value = 0;
      renderer.setRenderTarget(null);
    }

    const bloomActive = toggles.bloom && bloomStrength > 0.001;
    if (bloomActive) this.renderBloom();

    this.compositeUniforms.tScene.value = this.sceneTarget.texture;
    this.compositeUniforms.tBloomA.value = bloomActive ? this.bloomA[0].texture : this.blackTexture;
    this.compositeUniforms.tBloomB.value = bloomActive ? this.bloomA[1].texture : this.blackTexture;
    this.compositeUniforms.uExposure.value = renderer.toneMappingExposure;
    this.compositeUniforms.uBloomStrength.value = bloomActive ? bloomStrength : 0;

    if (toggles.fxaa) {
      this.drawPass(this.compositeMaterial, this.ldrTarget);
      this.fxaaUniforms.tDiffuse.value = this.ldrTarget.texture;
      const outWidth = output ? output.width : sceneWidth;
      const outHeight = output ? output.height : sceneHeight;
      this.fxaaUniforms.uTexelSize.value.set(1 / Math.max(1, outWidth), 1 / Math.max(1, outHeight));
      this.drawPass(this.fxaaMaterial, output);
    } else {
      this.drawPass(this.compositeMaterial, output);
    }
    renderer.setRenderTarget(null);
  }

  private createTargets(width: number, height: number): void {
    this.disposeTargets();
    this.width = width;
    this.height = height;
    const aoWidth = Math.max(1, Math.floor(width / 2));
    const aoHeight = Math.max(1, Math.floor(height / 2));
    const bloomWidth0 = Math.max(1, Math.floor(width / 4));
    const bloomHeight0 = Math.max(1, Math.floor(height / 4));
    const bloomWidth1 = Math.max(1, Math.floor(bloomWidth0 / 2));
    const bloomHeight1 = Math.max(1, Math.floor(bloomHeight0 / 2));

    this.sceneTarget = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      depthBuffer: true,
    });
    this.sceneTarget.texture.minFilter = THREE.LinearFilter;
    this.sceneTarget.texture.magFilter = THREE.LinearFilter;
    this.sceneTarget.texture.generateMipmaps = false;
    // Used by the composite to detect backdrop pixels (depth == 1) so the
    // studio backdrop keeps its original sRGB look instead of being tone mapped.
    const sceneDepth = new THREE.DepthTexture(width, height);
    sceneDepth.type = THREE.UnsignedIntType;
    sceneDepth.minFilter = THREE.NearestFilter;
    sceneDepth.magFilter = THREE.NearestFilter;
    this.sceneTarget.depthTexture = sceneDepth;

    const depth = new THREE.DepthTexture(aoWidth, aoHeight);
    depth.type = THREE.UnsignedIntType;
    depth.minFilter = THREE.NearestFilter;
    depth.magFilter = THREE.NearestFilter;
    this.aoNormalTarget = new THREE.WebGLRenderTarget(aoWidth, aoHeight, { depthBuffer: true });
    this.aoNormalTarget.texture.minFilter = THREE.NearestFilter;
    this.aoNormalTarget.texture.magFilter = THREE.NearestFilter;
    this.aoNormalTarget.depthTexture = depth;

    this.aoTarget = new THREE.WebGLRenderTarget(aoWidth, aoHeight, { depthBuffer: false });
    this.aoTarget.texture.minFilter = THREE.LinearFilter;
    this.aoTarget.texture.magFilter = THREE.LinearFilter;
    this.aoBlurTarget = new THREE.WebGLRenderTarget(aoWidth, aoHeight, { depthBuffer: false });
    this.aoBlurTarget.texture.minFilter = THREE.LinearFilter;
    this.aoBlurTarget.texture.magFilter = THREE.LinearFilter;

    const makeBloom = (w: number, h: number): THREE.WebGLRenderTarget => {
      const target = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false });
      target.texture.minFilter = THREE.LinearFilter;
      target.texture.magFilter = THREE.LinearFilter;
      target.texture.generateMipmaps = false;
      return target;
    };
    this.bloomA = [makeBloom(bloomWidth0, bloomHeight0), makeBloom(bloomWidth1, bloomHeight1)];
    this.bloomB = [makeBloom(bloomWidth0, bloomHeight0), makeBloom(bloomWidth1, bloomHeight1)];

    this.ldrTarget = new THREE.WebGLRenderTarget(width, height, { depthBuffer: false });
    this.ldrTarget.texture.minFilter = THREE.NearestFilter;
    this.ldrTarget.texture.magFilter = THREE.NearestFilter;

    this.compositeUniforms.tSceneDepth.value = sceneDepth;
    this.aoUniforms.tNormal.value = this.aoNormalTarget.texture;
    this.aoUniforms.tDepth.value = depth;
    this.aoBlurUniforms.tAo.value = this.aoTarget.texture;
    this.aoBlurUniforms.tDepth.value = depth;
    this.aoBlurUniforms.uTexelSize.value.set(1 / aoWidth, 1 / aoHeight);
    // Keep the shared material uniform on the freshly created target even if
    // the next render bypasses AO; otherwise it would hold a disposed texture.
    screenAoUniforms.map.value = this.aoBlurTarget.texture;
  }

  private disposeTargets(): void {
    // Materials sampling the AO target must not keep a disposed texture alive.
    resetScreenAo();
    const dispose = (target: THREE.WebGLRenderTarget | undefined): void => {
      if (!target) return;
      if (target.depthTexture) target.depthTexture.dispose();
      target.dispose();
    };
    dispose(this.sceneTarget);
    dispose(this.aoNormalTarget);
    dispose(this.aoTarget);
    dispose(this.aoBlurTarget);
    dispose(this.bloomA[0]);
    dispose(this.bloomA[1]);
    dispose(this.bloomB[0]);
    dispose(this.bloomB[1]);
    dispose(this.ldrTarget);
    this.bloomA = [];
    this.bloomB = [];
  }

  private drawPass(material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quadMesh.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.quadCamera);
  }

  private renderAo(camera: THREE.PerspectiveCamera): void {
    const renderer = this.renderer;
    const scene = this.scene;
    const previousOverride = scene.overrideMaterial;
    const previousBackground = scene.background;
    const previousFog = scene.fog;

    try {
      scene.overrideMaterial = this.normalMaterial;
      scene.background = null;
      scene.fog = null;
      renderer.setRenderTarget(this.aoNormalTarget);
      renderer.render(scene, camera);
    } finally {
      scene.overrideMaterial = previousOverride;
      scene.background = previousBackground;
      scene.fog = previousFog;
    }

    this.inverseProjection.copy(camera.projectionMatrix).invert();
    this.aoUniforms.uProjection.value.copy(camera.projectionMatrix);
    this.aoUniforms.uInvProjection.value.copy(this.inverseProjection);
    this.drawPass(this.aoMaterial, this.aoTarget);

    this.aoBlurUniforms.uInvProjection.value.copy(this.inverseProjection);
    this.drawPass(this.aoBlurMaterial, this.aoBlurTarget);
  }

  private renderBloom(): void {
    this.brightUniforms.tScene.value = this.sceneTarget.texture;
    this.brightUniforms.uTexel.value.set(1 / this.width, 1 / this.height);
    this.brightUniforms.uExposure.value = this.renderer.toneMappingExposure;
    this.drawPass(this.brightMaterial, this.bloomA[0]);

    this.blurLevel(this.bloomA[0], this.bloomB[0]);
    this.downsampleUniforms.tInput.value = this.bloomA[0].texture;
    this.downsampleUniforms.uTexel.value.set(1 / this.bloomA[0].width, 1 / this.bloomA[0].height);
    this.drawPass(this.downsampleMaterial, this.bloomA[1]);
    this.blurLevel(this.bloomA[1], this.bloomB[1]);
  }

  private blurLevel(a: THREE.WebGLRenderTarget, b: THREE.WebGLRenderTarget): void {
    this.blurUniforms.tInput.value = a.texture;
    this.blurUniforms.uDirection.value.set(1 / a.width, 0);
    this.drawPass(this.blurMaterial, b);
    this.blurUniforms.tInput.value = b.texture;
    this.blurUniforms.uDirection.value.set(0, 1 / a.height);
    this.drawPass(this.blurMaterial, a);
  }

  dispose(): void {
    this.disposeTargets();
    this.blackTexture.dispose();
    for (const target of [this.aoMaterial, this.aoBlurMaterial, this.brightMaterial, this.blurMaterial, this.downsampleMaterial, this.compositeMaterial, this.fxaaMaterial]) {
      target.dispose();
    }
    this.quadMesh.geometry.dispose();
    this.normalMaterial.dispose();
  }
}
