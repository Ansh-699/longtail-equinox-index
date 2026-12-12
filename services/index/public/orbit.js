// Orthographic ray casting. The planet, ring plane and satellites share the
// same coordinate system, so rings pass behind the night side as the view tilts.
(() => {
  const canvas = document.querySelector("#orbit");
  const pause = document.querySelector("#motion");
  const gl = canvas.getContext("webgl2", {antialias:false, depth:false, powerPreference:"low-power"});
  if (!gl) return;
  const vertex = `#version 300 es
  void main(){
    gl_Position=vec4(gl_VertexID==1?3.:-1., gl_VertexID==2?3.:-1.,0.,1.);
  }`;
  const fragment = `#version 300 es
  precision highp float;
  precision highp sampler3D;
  uniform vec2 size;
  uniform vec2 view;
  uniform float time,phase,satellites;
  uniform vec3 ice,fire;
  uniform sampler3D volume;
  out vec4 color;
  float hash(vec2 p){
    vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
    p3+=dot(p3,p3.yzx+33.33);
    return fract((p3.x+p3.y)*p3.z);
  }
  float noise(vec3 v){return texture(volume,v/64.).x;}
  float cloud(vec3 v){
    return noise(v)*.48+noise(v*2.05)*.26+noise(v*4.2)*.15+noise(v*8.1)*.075+noise(v*16.2)*.035;
  }
  mat2 turn(float a){
    return mat2(cos(a),sin(a),-sin(a),cos(a));
  }
  float stars(vec2 p,float frequency){
    vec2 cell=floor(p*frequency);
    float id=hash(cell+4.);
    vec2 center=.12+.76*vec2(hash(cell),hash(cell+1.));
    float v=length(fract(p*frequency)-center)*55./frequency;
    return step(.86,id)*exp(-v*v*50.)*(.3+id*.4)*(.76+.24*sin(id*72.+time));
  }
  float shadow(vec3 p,vec3 light){
    float along=dot(-p,light);
    return along>0. ? smoothstep(.93,1.07,length(p+along*light)):1.;
  }
  // Radial optical density of the ice and dust bands.
  float dust(float r){
    float density = smoothstep(1.12,1.43,r)*(1.-smoothstep(1.47,1.56,r))*.61;
    density+=smoothstep(1.48,1.61,r)*(1.-smoothstep(1.78,1.84,r))*.92;
    density+=smoothstep(1.84,1.87,r)*(1.-smoothstep(1.98,2.15,r))*.45;
    density+=.35*exp(-abs(r-2.19)*210.)+.42*exp(-abs(r-1.24)*180.);
    return density*(.38+.58*noise(vec3(20.*r,3.,8.))+.35*noise(vec3(164.*r,7.,1.))
          +.22*sin(297.*r)*(1.-smoothstep(.004,.016,fwidth(r))));
  }
  void main(){
    vec2 p=(gl_FragCoord.xy-.5*size)/min(size.y*.365,size.x*.205);
    float px=1./min(size.y*.365,size.x*.205);
    float angle=.285+view.x*.055+.048*sin(time*.23)+phase*.1;
    float tilt=.31+view.y*.10+.075*sin(time*.39);
    vec3 light=normalize(vec3(-.82+view.x*.09,.58+view.y*.23,-.32));
    vec2 sky=p+.03*view;
    float mist=cloud(vec3(sky*.85,2.+.025*time));
    vec3 space=vec3(.022,.026,.048);
    vec3 bg=space+ice*(.115+.37*mist)*exp(-1.34*length(p-vec2(-.7,.25)));
    bg+=fire*pow(max(0.,mist-.24),2.)*exp(-.99*abs(p.y-.29*p.x+.24));
    bg+=vec3(.79,.85,1.)*(stars(sky,13.)*.89+stars(sky*1.12,22.)*.39);
    vec2 q=turn(-angle)*p;
    vec3 lp=vec3(turn(-angle)*light.xy,light.z);
    vec3 ring=vec3(q,q.y/tan(tilt));
    float r=length(ring);
    float opacity=dust(r);
    float outside=length(p);
    float lightSide=max(0.,dot(normalize(p),normalize(light.xy)));
    vec3 rim=mix(ice,vec3(.99,.94,.93),.86*pow(lightSide,11.));
    float halo=max(0.,outside-1.);
    bg+=rim*(.26+.78*lightSide)*(.55*exp(-halo*28.)+.44*exp(-halo*4.8));
    bg+=ice*(.22+.4*lightSide)*exp(-halo*1.75);
    float z=sqrt(max(0.,1.-dot(q,q)));
    if (outside<=1.+px){
      vec3 N=vec3(q,z);
      vec3 tex=N;
      tex.yz=turn(-tilt)*tex.yz;
      tex.xz=turn(time*.096+view.x*.72+phase)*tex.xz;
      float warp=cloud(tex*4.+.29*noise(tex*10.));
      float belt=tex.y*12.+(warp-.5)*2.;
      float storm=cloud(vec3(tex.x*8.,belt*5.,tex.z*8.));
      float f=.42*cloud(vec3(tex.x*1.6,belt,tex.z*1.6))+.3*warp+.28*storm;
      float bands=.45+.25*sin(belt*1.71+warp*4.)+.13*sin(belt*5.7+storm*2.)
            +.045*sin(belt*38.)+.1*sin(16.*belt+storm*4.);
      float metal=smoothstep(.22,.78,bands*.4+f*.6);
      vec3 rock=mix(ice*.46+vec3(.02,.02,.06),mix(fire,vec3(1.),.32),metal);
      rock*=.43+.95*storm+.18*bands;
      float key=max(dot(N,lp),0.);
      float hit=(N.y-N.z*tan(tilt))/(lp.z*tan(tilt)-lp.y);
      if(hit>0.) key*=1.-.85*dust(length(N+hit*lp));
      float twilight=pow(1.-z,3.);
      vec3 shade=space+ice*.023+rock*(.05+key*1.22);
      shade+=rock*.06*max(0.,-q.y+.6*q.x);
      shade+=ice*pow(1.-z,1.4)*(.56+.8*lightSide)+rim*twilight*(.6+lightSide);
      shade+=fire*.24*max(-N.y,0.)*pow(1.-N.z,2.);
      bg=mix(bg,shade,1.-smoothstep(1.-px,1.+px,outside));
    }
    if (opacity>0. && (ring.z>z || outside>1.)){
      float lit=shadow(ring,lp);
      float twinkle=noise(ring*150.+time*.21);
      vec3 flakes=mix(ice,fire,.16+.61*noise(vec3(r*5.,1.,1.)));
      flakes=mix(flakes,vec3(1.),.16+.24*twinkle);
      bg=mix(bg,flakes*(.23+lit*(.78+.4*twinkle)),clamp(opacity,0.,1.));
    }
    // Each inner orbit is a basket constituent. Exclusions reduce the count.
    for(int i=0;i<8;i++){
      float index=float(i);
      if(index>=satellites) break;
      float a=index*2.4+time*(.29+.02*index)+phase+.5;
      float radius=2.28+mod(index,3.)*.154;
      vec3 center=radius*vec3(cos(a),sin(a)*sin(tilt),sin(a)*cos(tilt));
      if(outside<1. && center.z<z)continue;
      vec2 delta=q-center.xy;
      float d=length(delta);
      float s=.016+.021*mod(index,2.);
      bg+=ice*.7*exp(-d*30.);
      if (d<s+px){
        vec3 n=vec3(delta/s,sqrt(max(0.,1.-d*d/(s*s))));
        vec3 moon=mix(ice*.48,vec3(1.),.36+.64*max(dot(n,lp),0.));
        bg=mix(bg,moon,1.-smoothstep(s-px,s+px,d));
      }
    }
    vec2 flare=p-normalize(light.xy)*1.007;
    float fl=length(flare);
    bg+=vec3(1.,.74,.46)*(.77*exp(-fl*10.)+.35*exp(-abs(flare.y)*310.-abs(flare.x)*2.8));
    bg+=(hash(gl_FragCoord.xy)-.5)*.029;
    color=vec4(max(bg,vec3(0.)),1.);
  }`;
  const program=gl.createProgram();
  for (const [type,src] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
    const shader=gl.createShader(type);
    gl.shaderSource(shader,src);
    gl.compileShader(shader);
    gl.attachShader(program,shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) return;
  gl.useProgram(program);
  const u = Object.fromEntries(["size","view","time","phase","satellites","ice","fire"].map(n=>[n,gl.getUniformLocation(program,n)]));
  const noise=new Uint8Array(64**3);
  let seed=8709;
  for (let i=0;i<noise.length;i++) noise[i]=(seed=Math.imul(seed,1664525)+1013904223)>>>24;
  gl.bindTexture(gl.TEXTURE_3D,gl.createTexture());
  gl.texImage3D(gl.TEXTURE_3D,0,gl.R8,64,64,64,0,gl.RED,gl.UNSIGNED_BYTE,noise);
  gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  const palettes = [
    [.27,.48,1., 1.,.73,.61,0],
    [.76,.28,.17, 1.,.83,.48,1.8],
    [.15,.67,.63, .84,1.,.8,-.9],
    [.66,.23,.52, 1.,.58,.47,1.1]
  ];
  let current=palettes[0].slice(), target=palettes[0], count=0;
  let x=0,y=0,tx=0,ty=0, t=0, previous=0, frame=0, visible=true;
  const reduce=matchMedia("(prefers-reduced-motion: reduce)");
  let paused=reduce.matches;
  let scale=1, slowFrames=0;
  function size(){
    const dpr=Math.min(devicePixelRatio,1.6,1350/canvas.clientWidth)*scale;
    canvas.width=Math.max(1,Math.round(canvas.clientWidth*dpr));
    canvas.height=Math.max(1,Math.round(canvas.clientHeight*dpr));
    gl.viewport(0,0,canvas.width,canvas.height);
    gl.uniform2f(u.size,canvas.width,canvas.height);
    request();
  }
  function request(){
    if (!frame && visible && !document.hidden && !gl.isContextLost()) frame=requestAnimationFrame(draw);
  }
  function draw(now){
    frame=0;
    const elapsed=previous?now-previous:16;
    const delta=Math.min(60,elapsed)*.001;
    previous=now;
    if (!paused) t+=delta;
    // During sustained low frame rates, trade pixel density for smoother motion.
    slowFrames = elapsed>28 ? slowFrames+1 : Math.max(0,slowFrames-1);
    if (!paused && scale>.6 && slowFrames>=10){
      slowFrames=0; scale*=.82; size();
    }
    const ease=paused?1:1-Math.exp(-delta*5);
    x+=(tx-x)*ease; y+=(ty-y)*ease;
    for(let i=0;i<current.length;i++) current[i]+=(target[i]-current[i])*ease;
    gl.uniform1f(u.time,t);
    gl.uniform1f(u.satellites,count);
    gl.uniform1f(u.phase,current[6]);
    gl.uniform3fv(u.ice,current.slice(0,3)); gl.uniform3fv(u.fire,current.slice(3,6));
    gl.uniform2f(u.view,x,y);
    gl.drawArrays(gl.TRIANGLES,0,3);
    canvas.style.opacity="1";
    if(!paused) request();
  }
  const stage=canvas.closest(".hero");
  stage.addEventListener("pointermove",e=>{
    if(paused||e.pointerType==="touch")return;
    const box=stage.getBoundingClientRect();
    tx=(e.clientX-box.left)/box.width*2-1; ty=1-(e.clientY-box.top)/box.height*2;
  });
  stage.addEventListener("pointerleave",()=>{tx=ty=0});
  new ResizeObserver(size).observe(canvas);
  new IntersectionObserver(([entry])=>{ visible=entry.isIntersecting;request() }).observe(stage);
  document.addEventListener("visibilitychange",request);
  function sync(){
    pause.setAttribute("aria-label",paused?"Play orbit":"Pause orbit");
    pause.dataset.paused=String(paused);
    request();
  }
  canvas.addEventListener("webglcontextlost",()=>{
    cancelAnimationFrame(frame);
    visible=false;
    canvas.style.opacity="0";
    pause.hidden=true;
  });
  pause.hidden=false;
  pause.onclick=()=>{ paused=!paused;sync() };
  reduce.addEventListener("change",()=>{paused=reduce.matches;sync()});
  // Prices can arrive before the deferred shader has finished loading.
  const market=document.getElementById("main").dataset;
  window.setOrbit=()=>{
    const key=market.key;
    target=palettes[["SPACEX","ANTHROPIC","OPENAI","TSLA"].indexOf(key)]||palettes[0];
    count=Number(market.quotes)||0; request();
  };
  window.setOrbit();
  sync();
})();
