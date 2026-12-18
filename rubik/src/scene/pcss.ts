/**
 * PCSS (percentage-closer soft shadows): the penumbra widens with the distance
 * between occluder and receiver, so the shadow is sharp where the cube touches
 * the desk and soft where it floats above it.
 *
 * three.js renders the key light's shadow map into a depth texture that the
 * shader may only *compare* against (`sampler2DShadow`): a fragment asks "is
 * this point closer to the light than the stored depth?" and gets 0 or 1, never
 * the stored depth itself. PCSS needs the blocker's depth, so the classic
 * algorithm is adapted here without touching three's shadow pass:
 *
 *   1. Blocker search — sample a disc of the shadow map; where a sample is
 *      occluded at the receiver's depth, recover the stored depth with a
 *      binary search over the compare reference (6 steps over [0, receiver]:
 *      for this scene's near/far range that is ~0.13–0.17 world units of
 *      resolution at the cube and desk depths).
 *   2. Penumbra estimate — similar triangles between the modelled light disc
 *      (radius R), the blocker at distance d_b and the receiver at d_r:
 *      penumbra radius = R * (d_r - d_b) / d_b. For an orthographic shadow
 *      camera the depth buffer is linear in distance, so this is a direct
 *      conversion.
 *   3. Variable-radius PCF — Vogel-disk samples (rotated per pixel by
 *      interleaved gradient noise) over the penumbra radius.
 *
 * The patch is a string replacement inside three's `shadowmap_pars_fragment`
 * chunk, applied once before any material compiles. There are two variants:
 *
 *   - Raw depth (default, `BasicShadowMap`): three binds the shadow map's depth
 *     texture as a plain `sampler2D` without a compare function, so the
 *     injected `getShadow` reads the stored depth directly and the blocker
 *     search costs one fetch per sample instead of the 6-step binary search.
 *     The patched Basic branch keeps its `sampler2D` signature.
 *   - Compare (legacy, `PCFShadowMap`, `?shadow=pcf`): the PCF branch receives
 *     a `sampler2DShadow`; stored depth is recovered with the binary search
 *     described in step 1 above. Kept as an A/B fallback path.
 *
 * It keeps three's `getShadow` signature, frustum test and bias handling, so
 * the shadow mask, the "无阴影" debug mode and the desktop shadow check all
 * keep working unchanged.
 *
 * Both depth conventions are supported. Standard depth grows with distance
 * from the light; reversed depth (`USE_REVERSED_DEPTH_BUFFER`, three.js with
 * EXT_clip_control) stores near as 1 and far as 0. The patches switch the
 * occluder test / binary-search direction and the depth-to-distance conversion
 * under that define, so the penumbra estimate is correct either way.
 */
import * as THREE from 'three';

export interface PcssConfig {
  /** Shadow map resolution (must match `light.shadow.mapSize`). */
  mapSize: number;
  /** Width of the orthographic shadow frustum in world units. */
  frustumWidth: number;
  /** Shadow camera near / far (linear depth range for an ortho camera). */
  near: number;
  far: number;
  /** Radius of the light disc in world units: the softness "size" of the light. */
  lightRadius: number;
  /** How far the blocker search looks, in world units (must cover the largest penumbra). */
  searchRadius: number;
}

/** Parameters chosen for the key light in `lighting.ts`. */
export const DEFAULT_PCSS: PcssConfig = {
  mapSize: 2048,
  frustumWidth: 18,
  near: 1,
  far: 44,
  // The cube is a thick occluder: the shadow map stores its top face (~8.4-9.3
  // world units from the light) while the desk sits at ~12, so the penumbra
  // radius works out to R * (dR - dB) / dB — about 0.25-0.36 world units at
  // R = 0.8, i.e. 28-41 shadow texels. That is soft enough to read as an area
  // light while still keeping a solid umbra under the cube.
  lightRadius: 0.8,
  // 0.4 world units covers the lateral offset of the farthest blocker that can
  // still shadow the desk in this scene; it also bounds the PCF radius below.
  searchRadius: 0.4,
};

const SEARCH_SAMPLES = 8;
// 6 steps keep the tuned 60 fps budget; the comment above records the resulting
// depth resolution (~0.13–0.17 world units in this scene).
const DEPTH_STEPS = 6;
const FILTER_SAMPLES = 12;

const MARKER_START =
  'float getShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {';
const MARKER_END = '#elif defined( SHADOWMAP_TYPE_VSM )';
const BASIC_MARKER =
  'float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {';

/** Generates the replacement `getShadow` with the configuration baked in. */
export function pcssShadowFunction(config: PcssConfig): string {
  const worldPerTexel = config.frustumWidth / config.mapSize;
  const searchTexels = Math.max(1, config.searchRadius / worldPerTexel);
  const depthRange = config.far - config.near;

  const glsl = /* glsl */ `
		float pcssDepthAt( sampler2DShadow shadowMap, vec2 uv, float receiver ) {
			// The shadow sampler answers "is this point lit?"; a binary search
			// over ref recovers the stored depth.
			#ifdef USE_REVERSED_DEPTH_BUFFER
				// Reversed: near = 1, far = 0 and compare is GreaterEqual, so a
				// lit sample means stored <= mid; search for the stored depth
				// above the receiver (we already know the texel occludes it).
				float lo = clamp( receiver, 0.0, 1.0 );
				float hi = 1.0;
				for ( int i = 0; i < ${DEPTH_STEPS}; i ++ ) {
					float mid = 0.5 * ( lo + hi );
					if ( texture( shadowMap, vec3( uv, mid ) ) > 0.5 ) { hi = mid; } else { lo = mid; }
				}
				return 0.5 * ( lo + hi );
			#else
				// Standard: near = 0, far = 1 and compare is LessEqual, so a
				// lit sample means stored >= mid; search upwards from 0.
				float lo = 0.0;
				float hi = min( receiver, 1.0 );
				for ( int i = 0; i < ${DEPTH_STEPS}; i ++ ) {
					float mid = 0.5 * ( lo + hi );
					if ( texture( shadowMap, vec3( uv, mid ) ) > 0.5 ) { lo = mid; } else { hi = mid; }
				}
				return 0.5 * ( lo + hi );
			#endif
		}

		float pcssDistance( float z ) {
			#ifdef USE_REVERSED_DEPTH_BUFFER
				return ${config.far.toFixed(3)} - z * ${depthRange.toFixed(3)};
			#else
				return ${config.near.toFixed(3)} + z * ${depthRange.toFixed(3)};
			#endif
		}

		float getShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {

			float shadow = 1.0;

			shadowCoord.xyz /= shadowCoord.w;

			#ifdef USE_REVERSED_DEPTH_BUFFER

				shadowCoord.z -= shadowBias;

			#else

				shadowCoord.z += shadowBias;

			#endif

			bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
			bool frustumTest = inFrustum && shadowCoord.z <= 1.0;

			if ( frustumTest ) {

				vec2 texelSize = vec2( 1.0 ) / shadowMapSize;
				vec2 searchRadius = vec2( ${searchTexels.toFixed(3)} ) * texelSize;
				float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;
				float receiver = shadowCoord.z;

				// 1) blocker search — a screen-space disc the modelled light
				//    disc would project around this fragment.
				float blockerSum = 0.0;
				float blockerCount = 0.0;

				for ( int i = 0; i < ${SEARCH_SAMPLES}; i ++ ) {

					vec2 uv = shadowCoord.xy + vogelDiskSample( i, ${SEARCH_SAMPLES}, phi ) * searchRadius;
					if ( uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 ) continue;

					// Cheap reject: if the sample is lit at the receiver's
					// depth, nothing in that column is closer to the light.
					if ( texture( shadowMap, vec3( uv, receiver ) ) > 0.5 ) continue;

					blockerSum += pcssDepthAt( shadowMap, uv, receiver );
					blockerCount += 1.0;

				}

				if ( blockerCount > 0.5 ) {

					float blocker = blockerSum / blockerCount;

					// 2) penumbra radius from similar triangles. Depth is
					//    linear for the orthographic shadow camera, either
					//    convention (see pcssDistance).
					float dR = pcssDistance( receiver );
					float dB = pcssDistance( blocker );
					float radiusWorld = ${config.lightRadius.toFixed(3)} * ( dR - dB ) / max( dB, 0.001 );
					float radiusTexels = clamp( radiusWorld / ${worldPerTexel.toFixed(6)}, 1.0, ${searchTexels.toFixed(3)} );

					// 3) variable-radius PCF over the penumbra.
					shadow = 0.0;
					for ( int i = 0; i < ${FILTER_SAMPLES}; i ++ ) {
						vec2 uv = shadowCoord.xy + vogelDiskSample( i, ${FILTER_SAMPLES}, phi ) * radiusTexels * texelSize;
						uv = clamp( uv, vec2( 0.0 ), vec2( 1.0 ) );
						shadow += texture( shadowMap, vec3( uv, receiver ) );
					}
					shadow /= float( ${FILTER_SAMPLES} );

				}

			}

			return mix( 1.0, shadow, shadowIntensity );

		}

	`;

  return glsl;
}

/**
 * Raw-depth variant of the PCSS `getShadow` for three's `#else`
 * (BasicShadowMap) branch. In that mode three binds the depth texture without
 * a compare function, so it is declared as a plain `sampler2D` and the stored
 * depth is read straight from the map. The helper functions are declared here
 * because three only defines `interleavedGradientNoise` / `vogelDiskSample`
 * under `SHADOWMAP_TYPE_PCF`.
 */
export function rawPcssShadowFunction(config: PcssConfig): string {
  const worldPerTexel = config.frustumWidth / config.mapSize;
  const searchTexels = Math.max(1, config.searchRadius / worldPerTexel);
  const depthRange = config.far - config.near;

  const glsl = /* glsl */ `
		float pcssRawNoise( vec2 position ) {
			return fract( 52.9829189 * fract( dot( position, vec2( 0.06711056, 0.00583715 ) ) ) );
		}

		vec2 pcssRawVogelDisk( int sampleIndex, int samplesCount, float phi ) {
			const float goldenAngle = 2.399963229728653;
			float r = sqrt( ( float( sampleIndex ) + 0.5 ) / float( samplesCount ) );
			float theta = float( sampleIndex ) * goldenAngle + phi;
			return vec2( cos( theta ), sin( theta ) ) * r;
		}

		float pcssRawDistance( float z ) {
			#ifdef USE_REVERSED_DEPTH_BUFFER
				return ${config.far.toFixed(3)} - z * ${depthRange.toFixed(3)};
			#else
				return ${config.near.toFixed(3)} + z * ${depthRange.toFixed(3)};
			#endif
		}

		float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {

			float shadow = 1.0;

			shadowCoord.xyz /= shadowCoord.w;

			#ifdef USE_REVERSED_DEPTH_BUFFER

				shadowCoord.z -= shadowBias;

			#else

				shadowCoord.z += shadowBias;

			#endif

			bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
			bool frustumTest = inFrustum && shadowCoord.z <= 1.0;

			if ( frustumTest ) {

				vec2 texelSize = vec2( 1.0 ) / shadowMapSize;
				vec2 searchRadius = vec2( ${searchTexels.toFixed(3)} ) * texelSize;
				float phi = pcssRawNoise( gl_FragCoord.xy ) * 6.283185307179586;
				float receiver = shadowCoord.z;

				// 1) blocker search — average the stored depth of the texels
				//    that occlude the receiver. Raw depth: one fetch each.
				float blockerSum = 0.0;
				float blockerCount = 0.0;

				for ( int i = 0; i < ${SEARCH_SAMPLES}; i ++ ) {

					vec2 uv = shadowCoord.xy + pcssRawVogelDisk( i, ${SEARCH_SAMPLES}, phi ) * searchRadius;
					if ( uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 ) continue;

					float depth = texture2D( shadowMap, uv ).r;

					#ifdef USE_REVERSED_DEPTH_BUFFER
						if ( depth <= receiver ) continue;
					#else
						if ( depth >= receiver ) continue;
					#endif

					blockerSum += depth;
					blockerCount += 1.0;

				}

				if ( blockerCount > 0.5 ) {

					float blocker = blockerSum / blockerCount;

					// 2) penumbra radius from similar triangles. Depth is
					//    linear for the orthographic shadow camera, either
					//    convention (see pcssRawDistance).
					float dR = pcssRawDistance( receiver );
					float dB = pcssRawDistance( blocker );
					float radiusWorld = ${config.lightRadius.toFixed(3)} * ( dR - dB ) / max( dB, 0.001 );
					float radiusTexels = clamp( radiusWorld / ${worldPerTexel.toFixed(6)}, 1.0, ${searchTexels.toFixed(3)} );

					// 3) variable-radius PCF over the penumbra.
					shadow = 0.0;
					for ( int i = 0; i < ${FILTER_SAMPLES}; i ++ ) {
						vec2 uv = shadowCoord.xy + pcssRawVogelDisk( i, ${FILTER_SAMPLES}, phi ) * radiusTexels * texelSize;
						uv = clamp( uv, vec2( 0.0 ), vec2( 1.0 ) );
						float depth = texture2D( shadowMap, uv ).r;
						#ifdef USE_REVERSED_DEPTH_BUFFER
							shadow += step( depth, receiver );
						#else
							shadow += step( receiver, depth );
						#endif
					}
					shadow /= float( ${FILTER_SAMPLES} );

				}

			}

			return mix( 1.0, shadow, shadowIntensity );

		}

	`;

  return glsl;
}

/** Index of the matching `}` for the `{` at `open`. */
function matchingBrace(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Replaces the PCF `getShadow` in a shadow chunk source. Null if markers are missing. */
export function patchShadowChunk(source: string, config: PcssConfig): string | null {
  const start = source.indexOf(MARKER_START);
  if (start < 0) return null;

  const endMarker = source.indexOf(MARKER_END, start);
  if (endMarker < 0) return null;

  // The original function ends with the last `}` before the next #elif.
  const close = source.lastIndexOf('}', endMarker);
  if (close < start) return null;

  return source.slice(0, start) + pcssShadowFunction(config).trimStart() + source.slice(close + 1);
}

/**
 * Replaces the BasicShadowMap `getShadow` (the final `#else` branch of
 * `shadowmap_pars_fragment`, whose shadow map is a raw `sampler2D`) with the
 * raw-depth PCSS implementation. Null if the signature or its closing brace
 * cannot be located.
 */
export function patchShadowChunkBasic(source: string, config: PcssConfig): string | null {
  // The chunk has two sampler2D getShadow definitions (VSM and Basic); the
  // Basic branch is the last one in the #if chain.
  const start = source.lastIndexOf(BASIC_MARKER);
  if (start < 0) return null;

  const open = source.indexOf('{', start);
  if (open < 0) return null;
  const close = matchingBrace(source, open);
  if (close < start) return null;

  return source.slice(0, start) + rawPcssShadowFunction(config).trimStart() + source.slice(close + 1);
}

/**
 * Installs the compare-based PCSS patch into three's shadow chunk (legacy
 * path, `?shadow=pcf`).
 *
 * Must run before the first material compiles (materials compile lazily on the
 * first render). Safe to call more than once: the patch replaces only the
 * original three function, so a second call is a no-op on already patched
 * source.
 */
export function installPcss(config: PcssConfig = DEFAULT_PCSS): boolean {
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  const source = chunks.shadowmap_pars_fragment;
  if (typeof source !== 'string') return false;

  // Already patched by an earlier call: keep the existing configuration.
  if (source.includes('pcssDepthAt')) return true;

  const patched = patchShadowChunk(source, config);
  if (patched === null) return false;

  chunks.shadowmap_pars_fragment = patched;
  return true;
}

/**
 * Installs the raw-depth PCSS patch (default path, used with
 * `BasicShadowMap`). Safe to call more than once.
 */
export function installPcssRawDepth(config: PcssConfig = DEFAULT_PCSS): boolean {
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  const source = chunks.shadowmap_pars_fragment;
  if (typeof source !== 'string') return false;

  if (source.includes('pcssRawDistance')) return true;

  const patched = patchShadowChunkBasic(source, config);
  if (patched === null) return false;

  chunks.shadowmap_pars_fragment = patched;
  return true;
}
