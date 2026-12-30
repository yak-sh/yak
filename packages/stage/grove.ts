// Draw repeated scenery with vertex light, moving patches of sun and wind.
// Each batch shares one shape; a stamp's bend is the tip excursion in metres.
// @ts-types="npm:@types/three@^0.186.0"
import * as T from 'three'
import type { Triple } from './field.ts'
import { loop } from './sky.ts'
export type Stamp = {
  at: Triple
  size: Triple
  turn?: Triple
  color: T.ColorRepresentation
  bend?: number
  glow?: number
}
export type Wash = {
  mist: T.Color
  light: T.Color
  shade: T.Color
  near: number
  far: number
  clock: number
  bands: number
  dapple: number
  // World units per fleck. Omit for plain vertex colour.
  grain?: number
  // Local colour added at the centre, fading to zero at the radius.
  pools?: readonly { at: Triple; color: T.Color; radius: number }[]
}
let vertex = `
attribute vec2 response;
uniform float clock, bands, dapple, startFog, endFog;
uniform vec3 light, shade, mist;
varying vec3 paint;
#ifdef GRAIN
varying vec3 cell;
uniform float grain;
#endif
#if POOLS > 0
uniform vec4 sources[POOLS];
uniform vec3 tints[POOLS];
#endif
void main(){
 vec4 p=modelMatrix*instanceMatrix*vec4(position,1.);
 vec3 n=normalize(mat3(modelMatrix)*mat3(instanceMatrix)*(normal/vec3(dot(instanceMatrix[0].xyz,instanceMatrix[0].xyz),dot(instanceMatrix[1].xyz,instanceMatrix[1].xyz),dot(instanceMatrix[2].xyz,instanceMatrix[2].xyz))));
 p.x+=response.x*(position.y+.5)*sin(clock*2.4+p.x*1.2+p.z);
 float sun=dot(n,vec3(.52,.76,.39));
 float s=p.x-.67*p.y+sin(clock*.7+p.z)*.22;
 float t=p.z-.52*p.y;
 float leaf=sin(s*3.+sin(t*5.))+sin(t*3.7+s)+sin(s*7.-t*6.)*.5;
 float diffuse=max(0.,sun)*(1.-dapple*smoothstep(-.6,.8,leaf));
 if(bands>0.)diffuse=floor(diffuse*bands+.5)/bands;
 vec3 lit=shade*(.76+.24*n.y)+light*diffuse;
#ifdef GRAIN
 cell=(mat3(instanceMatrix)*position+instanceMatrix[3].xyz)/grain;
 lit*=.87+.24*clamp(position.y,-.5,.5);
 lit+=light*max(0.,sun)*dapple*smoothstep(.75,1.54,-leaf)*1.48;
#endif
#if POOLS > 0
 for(int i=0;i<POOLS;i++){
  vec3 delta=(p.xyz-sources[i].xyz)*sources[i].w;
  float falloff=max(0.,1.-dot(delta,delta));
  lit+=tints[i]*falloff*falloff;
 }
#endif
 vec3 c=instanceColor*(lit+response.y);
 vec4 v=viewMatrix*p;
 paint=mix(c,mist,smoothstep(startFog,endFog,-v.z));
 gl_Position=projectionMatrix*v;
}`
let fragment = `varying vec3 paint;
#ifdef GRAIN
varying vec3 cell;
float fleck(vec3 q){
 vec3 p=fract(floor(q)*vec3(.1031,.1030,.0973));
 p+=dot(p,p.yzx+33.33);
 return fract((p.x+p.y)*p.z)-.5;
}
#endif
void main(){
 vec3 c=paint;
#ifdef GRAIN
 float fade=1.-smoothstep(.5,2.,length(fwidth(cell)));
 c*=1.+fade*(.31*fleck(cell)+.19*fleck(cell*.41));
#endif
 gl_FragColor=vec4(c,1.);
#include <colorspace_fragment>
}`
export let grove = (
  shape: T.BufferGeometry,
  rows: readonly Stamp[],
  wash: Wash,
): T.InstancedMesh => {
  if (
    wash.grain !== undefined && !(wash.grain > 0 && Number.isFinite(wash.grain))
  ) {
    throw new RangeError('Use a positive grain size')
  }
  if (
    wash.pools?.some(({ radius }) => !(radius > 0 && Number.isFinite(radius)))
  ) {
    throw new RangeError('Use a positive light radius')
  }
  let geometry = shape.clone(), response = new Float32Array(rows.length * 2)
  geometry.setAttribute('response', new T.InstancedBufferAttribute(response, 2))
  let pools = wash.pools ?? []
  let material = new T.ShaderMaterial({
    defines: { POOLS: pools.length, GRAIN: !!wash.grain },
    vertexShader: vertex,
    fragmentShader: fragment,
    uniforms: {
      grain: { value: wash.grain },
      sources: {
        value: pools.map((p) => new T.Vector4(...p.at, 1 / p.radius)),
      },
      tints: { value: pools.map((p) => p.color) },
      clock: { value: loop(wash.clock) },
      light: { value: wash.light },
      shade: { value: wash.shade },
      mist: { value: wash.mist },
      startFog: { value: wash.near },
      endFog: { value: wash.far },
      bands: { value: wash.bands },
      dapple: { value: wash.dapple },
    },
  })
  let mesh = new T.InstancedMesh(geometry, material, rows.length),
    pose = new T.Object3D(),
    color = new T.Color()
  rows.forEach(({ at, size, turn, color: tint, bend, glow }, i) => {
    pose.position.set(...at)
    pose.scale.set(...size)
    pose.rotation.set(...(turn ?? [0, 0, 0] as Triple))
    pose.updateMatrix()
    mesh.setMatrixAt(i, pose.matrix)
    mesh.setColorAt(i, color.set(tint))
    response.set([bend ?? 0, glow ?? 0], 2 * i)
  })
  mesh.onBeforeRender = () => {
    material.uniforms.clock.value = loop(wash.clock)
  }
  mesh.computeBoundingSphere()
  mesh.boundingSphere!.radius += rows.reduce(
    (r, row) => Math.max(r, Math.abs(row.bend ?? 0)),
    0,
  )
  return mesh
}
