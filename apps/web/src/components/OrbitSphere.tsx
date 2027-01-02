import { useEffect, useRef } from 'react';

/** Real 3D animated orbit sphere (v2, reference-matched):
 *  WebGL raymarched sculptural sphere — glossy translucent lime
 *  blobs inside a matte silver shell, one thick silver band
 *  wrapping it, thin orbit wires, rotating live.
 *  Falls back to nothing (transparent) if WebGL is unavailable. */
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
mat3 rotZ(float a){float c=cos(a),s=sin(a);return mat3(c,s,0.,-s,c,0.,0.,0.,1.);}
float hash(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float noise(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float v=0.,a=.55;for(int i=0;i<4;i++){v+=a*noise(p);p=p*2.13+vec3(3.7);a*=.5;}return v;}
float sdTorus(vec3 p,vec2 q){vec2 d=vec2(length(p.xz)-q.x,p.y);return length(d)-q.y;}
float smin(float a,float b,float k){float h=clamp(.5+.5*(b-a)/k,0.,1.);return mix(b,a,h)-k*h*(1.-h);}
float sdCapsule(vec3 p,vec3 a,vec3 b,float r){vec3 pa=p-a,ba=b-a;float h=clamp(dot(pa,ba)/dot(ba,ba),0.,1.);return length(pa-ba*h)-r;}
vec3 body(vec3 p){return rotY(t*.32+1.2)*rotX(.20)*rotZ(-.06)*p;}
float map(vec3 p,out float mat){
  vec3 q=body(p);
  float disp=.11*(fbm(q*1.15)-.5)+.03*sin(4.*q.y+t*.5);
  float sphere=length(q)-(1.0+disp);
  float band=sdCapsule(p,vec3(-1.08,.34,.30),vec3(-.25,.50,.82),.128);
  band=smin(band,sdCapsule(p,vec3(-.25,.50,.82),vec3(.74,.26,.68),.138),.16);
  band=smin(band,sdCapsule(p,vec3(.74,.26,.68),vec3(.50,-.50,.80),.115),.16);
  band=smin(band,sdCapsule(p,vec3(.50,-.50,.80),vec3(.20,-1.08,.34),.092),.14);
  float d=smin(sphere,band,.14);
  mat = band<sphere+.02?1.:0.;
  vec3 w1=rotZ(-.20)*rotX(.66)*p;
  float wire1=sdTorus(w1,vec2(1.52,.0075));
  vec3 w2=rotZ(-.14)*rotX(.58)*p;
  float wire2=sdTorus(w2,vec2(1.60,.006));
  vec3 w3=rotZ(-.26)*rotX(.74)*p;
  float wire3=sdTorus(w3,vec2(1.45,.009));
  if(wire1<d){d=wire1;mat=2.;}
  if(wire2<d){d=wire2;mat=3.;}
  if(wire3<d){d=wire3;mat=2.;}
  return d;
}
vec3 normal(vec3 p){float m;float e=.0012;float d=map(p,m);
  return normalize(vec3(map(p+vec3(e,0,0),m)-d,map(p+vec3(0,e,0),m)-d,map(p+vec3(0,0,e),m)-d));}
void main(){
  vec2 uv=(2.*gl_FragCoord.xy-r)/min(r.x,r.y);
  vec3 ro=vec3(0.,.06,3.35);vec3 rd=normalize(vec3(uv.x,uv.y,-1.58));
  float dist=0.;float mat=0.;bool hit=false;vec3 p;
  for(int i=0;i<96;i++){p=ro+rd*dist;float d=map(p,mat);if(d<.0012){hit=true;break;}dist+=d*.82;if(dist>8.)break;}
  if(!hit){gl_FragColor=vec4(0.);return;}
  vec3 n=normal(p);
  vec3 light=normalize(vec3(-.6,.8,.7));
  vec3 light2=normalize(vec3(.8,-.25,.45));
  float diff=max(dot(n,light),0.);
  float diff2=max(dot(n,light2),0.);
  vec3 view=normalize(ro-p);
  float spec=pow(max(dot(reflect(-light,n),view),0.),90.);
  float spec2=pow(max(dot(reflect(-light2,n),view),0.),40.);
  float fres=pow(1.-max(dot(n,view),0.),3.);
  vec3 q=body(p);
  float patch=smoothstep(.43,.57,fbm(q*.88+vec3(2.1,5.4,1.3)));
  float vein=smoothstep(.82,.99,1.-abs(2.*fbm(q*2.6)-1.))*.55;
  vec3 lime=mix(vec3(.55,.72,.06),vec3(.88,.98,.38),diff);
  lime+=vein*vec3(.30,.34,.05)+fres*vec3(.45,.60,.08);
  vec3 shell=mix(vec3(.38,.47,.60),vec3(.93,.95,.97),pow(diff,.75));
  shell+=diff2*vec3(.10,.10,.12);
  vec3 col;
  if(mat<.5){
    col=mix(shell,lime,patch);
    col=col*(.42+.72*diff)+spec*mix(.55,1.15,patch)+spec2*.25+fres*vec3(.55,.65,.60)*.45;
  }else if(mat<1.5){
    vec3 band=mix(vec3(.42,.52,.68),vec3(.97,.98,1.),pow(diff,.8));
    col=band*(.45+.75*diff)+spec*1.25+spec2*.35+fres*vec3(.6,.7,.8)*.5;
  }else if(mat<2.5){
    col=vec3(.62,.70,.80)*(.5+.7*diff)+spec*.9;
  }else{
    col=vec3(.62,.85,.10)*(.5+.7*diff)+spec*.9;
  }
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
      gl.uniform1f(tLoc, reduced ? 2.4 : 2.4 + (performance.now() - start) / 1000);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (!reduced) raf = requestAnimationFrame(frame);
    };
    frame();
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} className="vy-orbit-sphere" role="img" aria-label="Animated 3D lime and silver orbit sphere" />;
}
