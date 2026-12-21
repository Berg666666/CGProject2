/**
 * PCSS（percentage-closer soft shadows，百分比渐近软阴影）：半影随遮挡物与
 * 接收面之间距离的增大而变宽，因此立方体贴近桌面处阴影锐利，悬浮于桌面上方
 * 时阴影柔和。
 *
 * three.js 会把主光源的阴影贴图渲染到一张深度纹理中，而 shader 只能对其
 * 进行*比较*（`sampler2DShadow`）：片元询问“该点是否比存储的深度更靠近
 * 光源？”，得到的只是 0 或 1，永远拿不到存储的深度本身。PCSS 需要遮挡物的
 * 深度，因此这里在不改动 three 阴影 pass 的前提下改造经典算法：
 *
 *   1. 遮挡物搜索（Blocker search）—— 对阴影贴图的一个圆盘区域采样；若某个
 *      采样点在接收面深度下被遮挡，则通过对比较参考值做二分查找来恢复存储
 *      深度（在 [0, receiver] 上迭代 6 步：对当前场景的 near/far 范围而言，
 *      在立方体和桌面深度处约为 0.13–0.17 世界单位的分辨率）。
 *   2. 半影估计（Penumbra estimate）—— 利用建模光源圆盘（半径 R）、距离
 *      d_b 处的遮挡物与距离 d_r 处的接收面之间的相似三角形：
 *      半影半径 = R * (d_r - d_b) / d_b。对于正交阴影相机，深度缓冲与距离
 *      呈线性关系，因此可直接换算。
 *   3. 可变半径 PCF —— 在半影半径范围内取 Vogel 圆盘采样（每个像素用交错
 *      梯度噪声旋转采样图案）。
 *
 * 补丁是对 three 的 `shadowmap_pars_fragment` shader chunk 做字符串替换，
 * 在任何材质编译之前执行一次。共有两种变体：
 *
 *   - 原始深度（默认，`BasicShadowMap`）：three 以不带比较函数的普通
 *     `sampler2D` 绑定阴影贴图的深度纹理，因此注入的 `getShadow` 可直接读取
 *     存储深度，遮挡物搜索每个采样只需一次纹理取样，而不必做 6 步二分查找。
 *     打过补丁的 Basic 分支保留其 `sampler2D` 签名。
 *   - 比较模式（旧版，`PCFShadowMap`，`?shadow=pcf`）：PCF 分支接收的是
 *     `sampler2DShadow`；存储深度通过上面第 1 步所述的二分查找恢复。保留为
 *     A/B 对照的备用路径。
 *
 * 它保留了 three 的 `getShadow` 签名、视锥测试和 bias 处理，因此阴影遮罩、
 * “无阴影”调试模式以及桌面阴影检查都能照常工作。
 *
 * 两种深度约定均受支持。标准深度随离光源距离增大而增大；反向深度
 * （`USE_REVERSED_DEPTH_BUFFER`，即启用 EXT_clip_control 的 three.js）
 * 将近平面存为 1、远平面存为 0。补丁会在该宏定义下切换遮挡测试 / 二分查找
 * 的方向以及深度到距离的换算，因此无论哪种约定，半影估计都是正确的。
 */
import * as THREE from 'three';

export interface PcssConfig {
  /** 阴影贴图分辨率（必须与 `light.shadow.mapSize` 一致）。 */
  mapSize: number;
  /** 正交阴影视锥的宽度（世界单位）。 */
  frustumWidth: number;
  /** 阴影相机的 near / far（正交相机的线性深度范围）。 */
  near: number;
  far: number;
  /** 光源圆盘半径（世界单位）：即光源的柔和“尺寸”。 */
  lightRadius: number;
  /** 遮挡物搜索的探测距离（世界单位，必须覆盖最大半影）。 */
  searchRadius: number;
}

/** 为 `lighting.ts` 中主光源选定的参数。 */
export const DEFAULT_PCSS: PcssConfig = {
  mapSize: 2048,
  frustumWidth: 18,
  near: 1,
  far: 44,
  // 立方体是较厚的遮挡物：阴影贴图记录的是它的顶面（距光源约 8.4-9.3 世界
  // 单位），而桌面位于约 12 处，因此按 R * (dR - dB) / dB 计算，半影半径在
  // R = 0.8 时约为 0.25-0.36 世界单位，即 28-41 个阴影 texel。这既柔和得
  // 足以被感知为面光源，又能在立方体下方保持扎实的本影。
  lightRadius: 0.8,
  // 0.4 世界单位足以覆盖本场景中仍能遮挡到桌面的最远遮挡物的横向偏移；
  // 同时也作为下方 PCF 半径的上限。
  searchRadius: 0.4,
};

const SEARCH_SAMPLES = 8;
// 6 步可在调优后的 60 fps 预算内完成；上方注释记录了由此得到的深度分辨率
// （本场景中约 0.13–0.17 世界单位）。
const DEPTH_STEPS = 6;
const FILTER_SAMPLES = 12;

const MARKER_START =
  'float getShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {';
const MARKER_END = '#elif defined( SHADOWMAP_TYPE_VSM )';
const BASIC_MARKER =
  'float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {';

/** 生成已固化配置的替换版 `getShadow`。 */
export function pcssShadowFunction(config: PcssConfig): string {
  const worldPerTexel = config.frustumWidth / config.mapSize;
  const searchTexels = Math.max(1, config.searchRadius / worldPerTexel);
  const depthRange = config.far - config.near;

  const glsl = /* glsl */ `
		float pcssDepthAt( sampler2DShadow shadowMap, vec2 uv, float receiver ) {
			// 阴影采样器只回答“该点是否受光”；通过对 ref 做二分查找来恢复
			// 存储深度。
			#ifdef USE_REVERSED_DEPTH_BUFFER
				// 反向深度：near = 1、far = 0，比较方式为 GreaterEqual，因此
				// 受光采样意味着 stored <= mid；在接收面之上搜索存储深度
				// （我们已知道该 texel 遮挡了它）。
				float lo = clamp( receiver, 0.0, 1.0 );
				float hi = 1.0;
				for ( int i = 0; i < ${DEPTH_STEPS}; i ++ ) {
					float mid = 0.5 * ( lo + hi );
					if ( texture( shadowMap, vec3( uv, mid ) ) > 0.5 ) { hi = mid; } else { lo = mid; }
				}
				return 0.5 * ( lo + hi );
			#else
				// 标准深度：near = 0、far = 1，比较方式为 LessEqual，因此
				// 受光采样意味着 stored >= mid；从 0 向上搜索。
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

				// 1) 遮挡物搜索 —— 建模光源圆盘会围绕该片元投影出的屏幕空间圆盘。
				float blockerSum = 0.0;
				float blockerCount = 0.0;

				for ( int i = 0; i < ${SEARCH_SAMPLES}; i ++ ) {

					vec2 uv = shadowCoord.xy + vogelDiskSample( i, ${SEARCH_SAMPLES}, phi ) * searchRadius;
					if ( uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 ) continue;

					// 快速剔除：若该采样点在接收面深度下受光，则该列中没有任何
					// 东西比它更靠近光源。
					if ( texture( shadowMap, vec3( uv, receiver ) ) > 0.5 ) continue;

					blockerSum += pcssDepthAt( shadowMap, uv, receiver );
					blockerCount += 1.0;

				}

				if ( blockerCount > 0.5 ) {

					float blocker = blockerSum / blockerCount;

					// 2) 由相似三角形求半影半径。对于正交阴影相机，无论采用哪种
					//    深度约定，深度都是线性的（见 pcssDistance）。
					float dR = pcssDistance( receiver );
					float dB = pcssDistance( blocker );
					float radiusWorld = ${config.lightRadius.toFixed(3)} * ( dR - dB ) / max( dB, 0.001 );
					float radiusTexels = clamp( radiusWorld / ${worldPerTexel.toFixed(6)}, 1.0, ${searchTexels.toFixed(3)} );

					// 3) 在半影范围内做可变半径 PCF。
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
 * PCSS `getShadow` 的原始深度变体，用于 three 的 `#else`（BasicShadowMap）
 * 分支。在该模式下，three 绑定深度纹理时不带比较函数，因此它以普通
 * `sampler2D` 声明，存储深度可直接从贴图中读取。辅助函数在此处自行声明，
 * 因为 three 只在 `SHADOWMAP_TYPE_PCF` 下定义 `interleavedGradientNoise` /
 * `vogelDiskSample`。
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

				// 1) 遮挡物搜索 —— 对遮挡接收面的 texel 的存储深度取平均。
				//    原始深度：每个 texel 只需一次取样。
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

					// 2) 由相似三角形求半影半径。对于正交阴影相机，无论采用哪种
					//    深度约定，深度都是线性的（见 pcssRawDistance）。
					float dR = pcssRawDistance( receiver );
					float dB = pcssRawDistance( blocker );
					float radiusWorld = ${config.lightRadius.toFixed(3)} * ( dR - dB ) / max( dB, 0.001 );
					float radiusTexels = clamp( radiusWorld / ${worldPerTexel.toFixed(6)}, 1.0, ${searchTexels.toFixed(3)} );

					// 3) 在半影范围内做可变半径 PCF。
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

/** 返回 `open` 处 `{` 所对应匹配 `}` 的索引。 */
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

/** 替换阴影 chunk 源码中的 PCF `getShadow`。若找不到标记则返回 null。 */
export function patchShadowChunk(source: string, config: PcssConfig): string | null {
  const start = source.indexOf(MARKER_START);
  if (start < 0) return null;

  const endMarker = source.indexOf(MARKER_END, start);
  if (endMarker < 0) return null;

  // 原函数以下一个 #elif 之前的最后一个 `}` 结束。
  const close = source.lastIndexOf('}', endMarker);
  if (close < start) return null;

  return source.slice(0, start) + pcssShadowFunction(config).trimStart() + source.slice(close + 1);
}

/**
 * 用原始深度版 PCSS 实现替换 BasicShadowMap 的 `getShadow`（即
 * `shadowmap_pars_fragment` 最后的 `#else` 分支，其阴影贴图为原始
 * `sampler2D`）。若无法定位函数签名或其右花括号则返回 null。
 */
export function patchShadowChunkBasic(source: string, config: PcssConfig): string | null {
  // 该 chunk 有两个 sampler2D 的 getShadow 定义（VSM 和 Basic）；Basic 分支是
  // #if 链中的最后一个。
  const start = source.lastIndexOf(BASIC_MARKER);
  if (start < 0) return null;

  const open = source.indexOf('{', start);
  if (open < 0) return null;
  const close = matchingBrace(source, open);
  if (close < start) return null;

  return source.slice(0, start) + rawPcssShadowFunction(config).trimStart() + source.slice(close + 1);
}

/**
 * 将基于比较的 PCSS 补丁安装到 three 的阴影 chunk 中（旧版路径，
 * `?shadow=pcf`）。
 *
 * 必须在第一个材质编译之前运行（材质在首次渲染时才延迟编译）。可安全重复
 * 调用：补丁只替换 three 的原始函数，因此对已打过补丁的源码再次调用不会产生
 * 任何效果。
 */
export function installPcss(config: PcssConfig = DEFAULT_PCSS): boolean {
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  const source = chunks.shadowmap_pars_fragment;
  if (typeof source !== 'string') return false;

  // 之前调用已打过补丁：保留现有配置。
  if (source.includes('pcssDepthAt')) return true;

  const patched = patchShadowChunk(source, config);
  if (patched === null) return false;

  chunks.shadowmap_pars_fragment = patched;
  return true;
}

/**
 * 安装原始深度版 PCSS 补丁（默认路径，配合 `BasicShadowMap` 使用）。可安全
 * 重复调用。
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
