// Bundle with esbuild 0.25 and three 0.180, see LITE.md.
import { WebGLRenderer, Scene, PerspectiveCamera, Points, ShaderMaterial, BufferGeometry, Float32BufferAttribute, AdditiveBlending } from 'three';

const canvas = document.querySelector('#lake');
const toggle = document.querySelector('#lakeToggle');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const stage = document.querySelector('.home-start');
let running = !motion.matches && localStorage.getItem('lakeMotion') !== 'off';
let visible = false, frame = 0, renderer, previous = 0;
const scene = new Scene();
const camera = new PerspectiveCamera(49, 1, .1, 24);
const uniforms = { time:{value:0}, pulse:{value:0}, pitch:{value:0}, aspect:{value:1} };
function resize(){
  const w=canvas.clientWidth, h=canvas.clientHeight;
  if (!renderer || !w || !h) return;
  renderer.setSize(w,h,false);
  camera.aspect=uniforms.aspect.value=w/h;
  camera.updateProjectionMatrix();
}
function setup(){
  const gl=canvas.getContext('webgl2',{alpha:true,powerPreference:'low-power'});
  if (!gl) return;
  renderer=new WebGLRenderer({canvas, context:gl, alpha:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.4));
  resize();
  const points=[];
  for(let i=0;i<190;i++) points.push(Math.random(),Math.random(),Math.random());
  const geometry=new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(points,3));
  const material=new ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,blending:AdditiveBlending,
    vertexShader:`
      uniform float time,pulse,pitch,aspect;
      varying float intensity;
      void main(){
        float z=2.0+position.z*5.0;
        float x=position.x+.018*sin(time*.46+z*8.);
        float y=fract(position.y+time*.025/z);
        float wave=pulse*exp(-pow(abs(x-pitch)*6.,2.));
        float light=.5+.5*sin(z*44.+time*1.7);
        intensity=(.24+.54*light+wave)*smoothstep(.0,.13,y)*(1.-smoothstep(.8,1.,y));
        gl_Position=projectionMatrix*vec4((x-.5)*aspect*z,(y-.5)*z+wave*.12,-z,1.);
        gl_PointSize=(18.+light*12.+wave*40.)/z;
      }`,
    fragmentShader:`
      varying float intensity;
      void main(){
        float d=length(gl_PointCoord-.5);
        gl_FragColor=vec4(1.,.76,.39,intensity*(exp(-9.*d)+.6*exp(-90.*d*d)));
      }`
  });
  const dust=new Points(geometry,material);
  dust.frustumCulled=false;
  scene.add(dust);
  new ResizeObserver(resize).observe(stage);
  canvas.dataset.renderer='three';
}
function draw(now){
  frame=requestAnimationFrame(draw);
  const dt=(now-previous)/1000;
  if(dt<.033)return;
  previous=now;
  uniforms.time.value+=Math.min(dt,.06);
  uniforms.pulse.value*=.92;
  renderer.render(scene,camera);
}
function sync(){
  cancelAnimationFrame(frame);
  const active=visible && running && !document.hidden;
  if(active && !renderer) {
    try {setup();} catch { renderer=null; }
    if(!renderer) {canvas.dataset.renderer='fallback';running=false;toggle.hidden=true;}
  }
  canvas.hidden=!active || !renderer;
  if(active && renderer) frame=requestAnimationFrame(draw);
  toggle.setAttribute('aria-pressed',String(running));
  toggle.title=toggle.ariaLabel=running?'暂停背景动效':'播放背景动效';
}
toggle.addEventListener('click',()=>{running=!running;localStorage.setItem('lakeMotion',running?'on':'off');sync();});
document.addEventListener('visibilitychange',sync);
motion.addEventListener('change',()=>{running=!motion.matches && localStorage.getItem('lakeMotion')!=='off';sync();});
document.addEventListener('piano:note',({detail})=>{uniforms.pitch.value=detail;uniforms.pulse.value=1;});
new IntersectionObserver(([e])=>{visible=e.isIntersecting;sync();}).observe(stage);
