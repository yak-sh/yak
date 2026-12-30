// Draw repeated scenery with vertex light, moving patches of sun and wind.
// Each batch shares one shape; a stamp's bend is the tip excursion in metres.
// @ts-types="npm:@types/three@^0.186.0"
import * as T from 'three'
import type { Triple } from './field.ts'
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
}
let vertex = `
attribute vec2 response;
uniform float clock, bands, dapple, startFog, endFog;
uniform vec3 light, shade, mist;
varying vec3 paint;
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
 vec3 c=instanceColor*(lit+response.y);
 vec4 v=viewMatrix*p;
 paint=mix(c,mist,smoothstep(startFog,endFog,-v.z));
 gl_Position=projectionMatrix*v;
}`
let fragment = `varying vec3 paint;
void main(){gl_FragColor=vec4(paint,1.);
#include <colorspace_fragment>
}`
export let grove = (
  shape: T.BufferGeometry,
  rows: readonly Stamp[],
  wash: Wash,
): T.InstancedMesh => {
  let geometry = shape.clone(), response = new Float32Array(rows.length * 2)
  geometry.setAttribute('response', new T.InstancedBufferAttribute(response, 2))
  let material = new T.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: fragment,
    uniforms: {
      clock: { value: wash.clock },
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
    material.uniforms.clock.value = wash.clock
  }
  mesh.computeBoundingSphere()
  mesh.boundingSphere!.radius += rows.reduce(
    (r, row) => Math.max(r, Math.abs(row.bend ?? 0)),
    0,
  )
  return mesh
}
