import * as THREE from "../vendor/three.module.min.js";

const MARKER = "/* homelife-pcss-v1 */";
let installed = false;

export function isPcssInstalled() {
  return installed;
}

// Idempotently patches Three.js r170 PCF_SOFT shadow lookup so shadowRadius > 1.05
// runs a 12-tap Poisson blocker search + variable-penumbra 16-tap PCF, while
// shadowRadius <= 1.05 falls back to stock 9-tap PCFSoft with zero recompilation.
export function installPcssShadow() {
  if (installed) return true;
  const chunk = THREE.ShaderChunk?.shadowmap_pars_fragment;
  if (typeof chunk !== "string") return false;
  if (chunk.includes(MARKER)) {
    installed = true;
    return true;
  }
  const startMarker = "#elif defined( SHADOWMAP_TYPE_PCF_SOFT )";
  const endMarker = "#elif defined( SHADOWMAP_TYPE_VSM )";
  const iStart = chunk.indexOf(startMarker);
  const iEnd = chunk.indexOf(endMarker);
  if (iStart === -1 || iEnd === -1 || iEnd <= iStart) return false;

  const stockBody = chunk.slice(iStart + startMarker.length, iEnd);
  const patched = `${startMarker}
			${MARKER}
			if ( shadowRadius > 1.05 ) {
				vec2 texelSize = vec2( 1.0 ) / shadowMapSize;
				vec2 uv = shadowCoord.xy;
				float zReceiver = shadowCoord.z;
				float pcssIgn = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
				float pcssAng = pcssIgn * 6.2831853;
				float pcssCa = cos( pcssAng );
				float pcssSa = sin( pcssAng );
				mat2 pcssRot = mat2( pcssCa, -pcssSa, pcssSa, pcssCa );
				vec2 pcssSearchR = texelSize * ( 4.5 * shadowRadius );
				float pcssBlockerSum = 0.0;
				float pcssBlockerCount = 0.0;
				vec2 pcssTap;
				float pcssDepth;
				for ( int bi = 0; bi < 12; bi++ ) {
					if ( bi == 0 ) pcssTap = vec2( -0.9420, -0.3991 );
					else if ( bi == 1 ) pcssTap = vec2( 0.9456, -0.7689 );
					else if ( bi == 2 ) pcssTap = vec2( -0.0942, -0.9294 );
					else if ( bi == 3 ) pcssTap = vec2( 0.3450, 0.2939 );
					else if ( bi == 4 ) pcssTap = vec2( -0.9159, 0.4577 );
					else if ( bi == 5 ) pcssTap = vec2( -0.8154, -0.8791 );
					else if ( bi == 6 ) pcssTap = vec2( -0.3828, 0.2768 );
					else if ( bi == 7 ) pcssTap = vec2( 0.9748, 0.7565 );
					else if ( bi == 8 ) pcssTap = vec2( 0.4432, -0.9751 );
					else if ( bi == 9 ) pcssTap = vec2( 0.5374, -0.4737 );
					else if ( bi == 10 ) pcssTap = vec2( -0.2650, -0.4189 );
					else pcssTap = vec2( 0.7920, 0.1909 );
					pcssDepth = unpackRGBAToDepth( texture2D( shadowMap, clamp( uv + ( pcssRot * pcssTap ) * pcssSearchR, vec2( 0.0 ), vec2( 1.0 ) ) ) );
					if ( pcssDepth < zReceiver ) {
						pcssBlockerSum += pcssDepth;
						pcssBlockerCount += 1.0;
					}
				}
				if ( pcssBlockerCount < 0.5 ) {
					shadow = 1.0;
				} else {
					float pcssAvgBlocker = pcssBlockerSum / pcssBlockerCount;
					float pcssDist = max( 0.0, zReceiver - pcssAvgBlocker );
					float pcssPenumbra = clamp( 1.8 + pcssDist * 260.0, 1.8, 3.8 * shadowRadius );
					vec2 pcssFilterR = pcssPenumbra * texelSize;
					float pcssSum = 0.0;
					for ( int si = 0; si < 16; si++ ) {
						if ( si == 0 ) pcssTap = vec2( -0.9420, -0.3991 );
						else if ( si == 1 ) pcssTap = vec2( 0.9456, -0.7689 );
						else if ( si == 2 ) pcssTap = vec2( -0.0942, -0.9294 );
						else if ( si == 3 ) pcssTap = vec2( 0.3450, 0.2939 );
						else if ( si == 4 ) pcssTap = vec2( -0.9159, 0.4577 );
						else if ( si == 5 ) pcssTap = vec2( -0.8154, -0.8791 );
						else if ( si == 6 ) pcssTap = vec2( -0.3828, 0.2768 );
						else if ( si == 7 ) pcssTap = vec2( 0.9748, 0.7565 );
						else if ( si == 8 ) pcssTap = vec2( 0.4432, -0.9751 );
						else if ( si == 9 ) pcssTap = vec2( 0.5374, -0.4737 );
						else if ( si == 10 ) pcssTap = vec2( -0.2650, -0.4189 );
						else if ( si == 11 ) pcssTap = vec2( 0.7920, 0.1909 );
						else if ( si == 12 ) pcssTap = vec2( -0.2419, 0.9971 );
						else if ( si == 13 ) pcssTap = vec2( -0.8141, 0.9144 );
						else if ( si == 14 ) pcssTap = vec2( 0.1998, 0.7864 );
						else pcssTap = vec2( 0.1438, -0.1410 );
						pcssSum += texture2DCompare( shadowMap, clamp( uv + ( pcssRot * pcssTap ) * pcssFilterR, vec2( 0.0 ), vec2( 1.0 ) ), zReceiver );
					}
					shadow = pcssSum / 16.0;
				}
			} else {
				${stockBody}
			}
		`;

  THREE.ShaderChunk.shadowmap_pars_fragment = chunk.slice(0, iStart) + patched + chunk.slice(iEnd);
  installed = true;
  return true;
}
