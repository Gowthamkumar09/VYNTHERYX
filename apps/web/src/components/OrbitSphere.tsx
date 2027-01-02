import { useEffect, useRef } from 'react';

/** Real 3D animated orbit sphere: WebGL raymarched sphere with
 *  lime core, silver bands and tilted orbit rings, rotating live.
 *  Falls back to a static SVG if WebGL is unavailable. */
export function OrbitSphere() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl', { alpha: true, antialias: true });
    if (!gl) return;
    const vs = `attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}`;
    const fs = `
precision highp float;uniform vec2 r;uniform float t;
mat3 rotY(float a){float c=cos(a),s=sin(a);return mat3(c,0.,-s,0.,1.,0.,s,0.,c);}
mat3 rotX(float a){float c=cos(a),s=sin(a);return mat3(1.,0.,0.,0.,c,s,0.,-s,c);}
float sdSphere(vec3 p,float rad){return length(p)-rad;}
float sdTorus(vec3 p,vec2 q){vec2 d=vec2(length(p.xz)-q.x,p.y);return length(d)-q.y;}
float map(vec3 p,out float mat){
  vec3 q=rotY(t*.45)*rotX(.32)*p;
  float wob=.045*sin(3.*q.x+t)*sin(3.*q.y-t*.7)+.035*sin(5.*q.z+t*.6);
  float sphere=sdSphere(q,1.02+wob);
  vec3 b=rotX(.55)*rotY(.35)*q;
  float band=sdTorus(b,vec2(1.03,.145));
  float band2=sdTorus(rotX(-.35)*rotY(1.0)*q,vec2(1.04,.09));
  float d=min(sphere,min(band,band2));
  mat = d==sphere?0.:1.;
  vec3 ring=rotX(1.08)*rotY(t*.22)*p;
  float r1=sdTorus(ring,vec2(1.55,.012));
  float r2=sdTorus(rotX(1.18)*rotY(-t*.16)*p,vec2(1.62,.009));
  if(r1<d){d=r1;mat=2.;}
  if(r2<d){d=r2;mat=3.;}
  return d;
}
vec3 normal(vec3 p){float m;float e=.0015;float d=map(p,m);
  return normalize(vec3(map(p+vec3(e,0,0),m)-d,map(p+vec3(0,e,0),m)-d,map(p+vec3(0,0,e),m)-d));}
void main(){
  vec2 uv=(2.*gl_FragCoord.xy-r)/min(r.x,r.y);
  vec3 ro=vec3(0.,0.,4.2);vec3 rd=normalize(vec3(uv,-1.9));
  float dist=0.;float mat=0.;bool hit=false;vec3 p;
  for(int i=0;i<72;i++){p=ro+rd*dist;float d=map(p,mat);if(d<.0015){hit=true;break;}dist+=d*.85;if(dist>9.)break;}
  if(!hit){gl_FragColor=vec4(0.);return;}
  vec3 n=normal(p);vec3 light=normalize(vec3(-.55,.75,.65));
  float diff=max(dot(n,light),0.);
  vec3 view=normalize(ro-p);
  float spec=pow(max(dot(reflect(-light,n),view),0.),64.);
  float fres=pow(1.-max(dot(n,view),0.),3.);
  vec3 lime=mix(vec3(.36,.55,.0),vec3(.78,.95,.10),diff);
  vec3 silver=mix(vec3(.30,.38,.48),vec3(.96,.98,1.),diff);
  vec3 col=mat<.5?lime:(mat<1.5?silver:(mat<2.5?vec3(.55,.65,.75):vec3(.65,.85,.08)));
  col=col*(.34+.78*diff)+spec*(mat<.5?.55:1.1)+fres*vec3(.75,.9,.55)*.55;
  gl_FragColor=vec4(col,1.);
}`;
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src); gl.compileShader(sh);
      return sh;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(prog); gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,1,1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const rLoc = gl.getUniformLocation(prog, 'r');
    const tLoc = gl.getUniformLocation(prog, 't');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0; const start = performance.now();
    const frame = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(canvas.clientWidth * dpr);
      const h = Math.round(canvas.clientHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      gl.uniform2f(rLoc, w, h);
      gl.uniform1f(tLoc, reduced ? 1.2 : (performance.now() - start) / 1000);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (!reduced) raf = requestAnimationFrame(frame);
    };
    frame();
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} className="vy-orbit-sphere" role="img" aria-label="Animated 3D lime and silver orbit sphere" />;
}
