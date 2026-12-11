import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// Geometry is a visual symbol for a registered unit, never measured plant geometry.
const tones = { idle: '#8ca99e', active: '#2c947e', attention: '#dc655c', candidate: '#c99b4d' };
const v = (x=0,y=0,z=0) => new THREE.Vector3(x,y,z);
export class FacilityScene {
  constructor(host, options) {
    this.host=host;this.options=options;this.dead=false;this.abort=new AbortController();
    this.units=[];this.items=[];this.selected='';this.view='perspective';this.showLabels=true;this.motion=false;this.dirty=true;this.showDistances=true;this.distanceItems=[];
    this.materials=new Map();this.geometries=new Map();this.previousTime=0;
    this.scene=new THREE.Scene();this.scene.background=new THREE.Color('#e9f0ea');
    this.scene.fog=new THREE.Fog('#e9f0ea',650,1050);
    this.camera=new THREE.PerspectiveCamera(38,1,.1,1200);
    this.renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,powerPreference:'low-power'});
    this.renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.6));
    this.renderer.shadowMap.enabled=true;this.renderer.shadowMap.type=THREE.PCFShadowMap;
    this.renderer.outputColorSpace=THREE.SRGBColorSpace;this.renderer.toneMapping=THREE.ACESFilmicToneMapping;this.renderer.toneMappingExposure=1.25;
    this.canvas=this.renderer.domElement;this.canvas.tabIndex=0;this.canvas.id='mxf-3d-canvas';
    this.canvas.setAttribute('aria-label','三维企业沙盘。拖动旋转，右键拖动平移，滚轮缩放；方向键旋转，加减号缩放，0 恢复。也可点击建设单元清单。');
    host.append(this.canvas);this.labels=document.createElement('div');this.labels.className='mxf-3d-labels';host.append(this.labels);
    this.controls=new OrbitControls(this.camera,this.canvas);this.controls.enableDamping=true;this.controls.dampingFactor=.09;
    this.controls.maxPolarAngle=Math.PI*.47;this.controls.minPolarAngle=.015;this.controls.minDistance=35;this.controls.maxDistance=650;
    this.controls.autoRotateSpeed=.4;this.controls.panSpeed=.7;this.controls.zoomSpeed=.7;
    this.controls.addEventListener('change',()=>{this.dirty=true;});
    this.controls.addEventListener('start',()=>{if(this.motion){this.setMotion(false);this.options.onMotion?.(false);}});
    this.ray=new THREE.Raycaster();this.pointer=new THREE.Vector2();this.sun=new THREE.DirectionalLight('#fff3da',3.5);
    this.sun.position.set(-55,95,50);this.sun.castShadow=true;this.sun.shadow.mapSize.set(2048,2048);
    Object.assign(this.sun.shadow.camera,{left:-85,right:85,top:85,bottom:-85,near:1,far:240});
    this.sun.shadow.normalBias=.12;this.sun.shadow.bias=-.00015;this.sun.shadow.radius=3;
    this.scene.add(this.sun,new THREE.HemisphereLight('#f6ffff','#9eaf96',2.4));
    const fill=new THREE.DirectionalLight('#c1e1ef',1.1);fill.position.set(60,35,-65);this.scene.add(fill);
    this.base=new THREE.Group();this.roads=new THREE.Group();this.world=new THREE.Group();this.links=new THREE.Group();this.distances=new THREE.Group();this.scene.add(this.base,this.roads,this.world,this.links,this.distances);
    this.environment();this.bind();this.resize();this.fit();this.frame=requestAnimationFrame(t=>this.tick(t));
  }
  mat(color,metalness=0,roughness=.7) {
    const key=[color,metalness,roughness].join('|');if(!this.materials.has(key))this.materials.set(key,new THREE.MeshStandardMaterial({color,metalness,roughness}));return this.materials.get(key);
  }
  geo(key,create) {if(!this.geometries.has(key))this.geometries.set(key,create());return this.geometries.get(key);}
  mesh(group,geometry,material,x,y,z) {const m=new THREE.Mesh(geometry,material);m.position.set(x,y,z);m.castShadow=true;m.receiveShadow=true;group.add(m);return m;}
  box(group,x,y,z,w,h,d,color,metal=0) {return this.mesh(group,this.geo(`box:${w},${h},${d}`,()=>new THREE.BoxGeometry(w,h,d)),this.mat(color,metal),x,y,z);}
  cylinder(group,x,y,z,r,h,color,top=r) {return this.mesh(group,this.geo(`cyl:${r},${top},${h}`,()=>new THREE.CylinderGeometry(top,r,h,28)),this.mat(color,.3,.4),x,y,z);}
  environment() {
    this.box(this.base,0,-2.3,0,115,3.7,108,'#b8cbbb');
    this.box(this.base,0,-.5,0,114,1.2,107,'#d7e2d2');
    for(const x of [-53,53]){this.box(this.base,x,.2,0,.3,.3,103,'#b0c2ae');for(let z=-46;z<=46;z+=9)this.tree(x, z);}
    for(const z of [-50,50])for(const x of [-43,-31,-19,19,31,43])this.tree(x,z);
    // Discrete perimeter wall, entry and lighting, all decorative schematic elements.
    this.box(this.base,0,.65,-52,113,1.2,.35,'#b0c3b2');this.box(this.base,-56,.65,0,.35,1.2,104,'#b0c3b2');this.box(this.base,56,.65,0,.35,1.2,104,'#b0c3b2');
    for(const x of [-31,31])this.box(this.base,x,.65,52,48,1.2,.35,'#b0c3b2');
    for(const x of [-6,6]){this.box(this.base,x,2,50,1.2,4,1.2,'#466d60');}
    for(let i=0;i<5;i++)this.box(this.base,-4+i*2,.26,48,1.1,.03,3,'#f4f1dc');
    const ground=this.mesh(this.base,this.geo('ground',()=>new THREE.PlaneGeometry(1500,1500)),this.mat('#e9f0ea'),0,-4.3,0);ground.rotation.x=-Math.PI/2;ground.castShadow=false;
  }
  roadLayout() {
    this.roads.clear();
    const axes=['x','y'].map(axis=>[...new Set(this.units.map(u=>Number(u[axis])-50))].sort((a,b)=>a-b));
    axes.forEach((coords,axis)=>{
      const lanes=[-48,48];for(let i=1;i<coords.length;i++)if(coords[i]-coords[i-1]>14)lanes.push((coords[i]+coords[i-1])/2);
      for(const lane of lanes){this.box(this.roads,axis?0:lane,.13,axis?lane:0,axis?99:2.8,.1,axis?2.8:99,'#a5b5af');for(let j=-45;j<=45;j+=7)this.box(this.roads,axis?j:lane,.21,axis?lane:j,axis?1.6:.1,.02,axis?.1:1.6,'#edf1dc');}
    });
  }
  tree(x,z) {this.cylinder(this.base,x,1,z,.23,2,'#a38f71');const tree=this.mesh(this.base,this.geo('tree',()=>new THREE.IcosahedronGeometry(1.65,1)),this.mat('#7da58b'),x,3,z);tree.scale.set(.8,1.25,.8);}
  tank(g,x,z,h=7,r=2.35) {
    this.cylinder(g,x,.35,z,r+.25,.5,'#b1c2ba');this.cylinder(g,x,h/2+.6,z,r,h,'#d1dedb');
    const roof=this.mesh(g,this.geo(`tankroof:${r}`,()=>new THREE.SphereGeometry(r,24,10,0,Math.PI*2,0,Math.PI/2)),this.mat('#f0f3e9',.35,.3),x,h+.6,z);roof.scale.y=.22;
    for(const y of [1.2,h*.55,h+.5]){const band=this.mesh(g,this.geo(`ring:${r}`,()=>new THREE.TorusGeometry(r+.025,.06,6,32)),this.mat('#8da9a3',.45),x,y,z);band.rotation.x=Math.PI/2;}
    this.cylinder(g,x,h+1.2,z,.22,.9,'#628d7c');
    this.box(g,x+r+.15,h/2,z,.16,h,.22,'#77978d');
  }
  building(unit) {
    const g=new THREE.Group(), type=unit.kind, name=unit.name;
    g.position.set((Number(unit.x)||0)-50,.22,(Number(unit.y)||0)-50);
    const size=this.units.length>36?.55:this.units.length>16?.78:1;g.scale.setScalar(size);
    this.box(g,0,.1,0,17,.22,14,'#c2d2c4');
    let height=8;
    if(/水池|事故池|污水|循环水池/.test(name)) {
      height=2;this.box(g,0,.6,0,13,1.1,9,'#baccc7');
      for(const x of [-3.3,3.3]){this.box(g,x,1.2,0,5.7,.08,7.5,'#75b9b8');this.box(g,x,1.25,0,.15,.14,7.5,'#e3e9de');}
      this.box(g,0,1.1,0,.45,1.2,9,'#e4eadf');
    } else if(type==='储存'&&/罐|储液/.test(name)) {
      height=9;this.box(g,0,.4,0,15,.6,12,'#b4c4bb');for(const [x,z] of [[-3.6,-2.2],[3.6,-2.2],[0,3.4]])this.tank(g,x,z);
    } else if(type==='办公') {
      height=/门卫|餐厅/.test(name)?4:11;this.box(g,0,height/2,0,12,height,7.5,'#ececdd');
      for(let y=2;y<height;y+=2.7){this.box(g,0,y,3.78,10.8,1.25,.07,'#719d9d');this.box(g,6.03,y,0,.07,1.25,5.8,'#719d9d');for(let x=-4;x<6;x+=2)this.box(g,x,y,3.85,.12,1.4,.12,'#ceded3');}
      this.box(g,0,height+.25,0,12.8,.55,8.3,'#5f8f7d');this.box(g,-3,height+1,0,3.4,1,2.7,'#bbcdc0');
    } else if(/空压|冷冻|水泵/.test(name)) {
      height=7;this.box(g,-2.3,2.3,0,8,4.6,8,'#d2e0d4');this.box(g,-2.3,4.8,0,8.6,.45,8.6,'#6f9d93');
      for(const z of [-2.5,2.5]){this.cylinder(g,4,3.8,z,1.6,7.6,'#bdd2ce');this.cylinder(g,4,7.8,z,1.65,.45,'#80a59c');}
    } else {
      const production=type==='生产';height=production?7:5;
      this.box(g,0,height/2,0,13,height,9,'#d8e4d9');
      const roofShape=new THREE.Shape();roofShape.moveTo(-7,0);roofShape.lineTo(0,2.2);roofShape.lineTo(7,0);roofShape.closePath();
      const roof=this.mesh(g,this.geo('pitched-roof',()=>new THREE.ExtrudeGeometry(roofShape,{depth:9.7,bevelEnabled:false})),this.mat(production?'#4e8a80':'#77998a',.15),0,height,-4.85);
      for(let x=-6;x<=6;x+=1.5){this.box(g,x,height+.12,-3.5,.08,.18,2.2,'#b5d3c2');this.box(g,x,height+.12,3.5,.08,.18,2.2,'#b5d3c2');}
      for(const x of [-4.4,0,4.4]){this.box(g,x,height*.6,4.53,2.7,1.1,.08,'#82afa8');this.box(g,x,1.1,4.6,1.5,2.2,.22,'#789d8d');}
      if(production){this.tank(g,8,-1.8,8,1.05);this.tank(g,8,2,6.3,1.05);height=10;}
    }
    // The outline communicates record status, never physical risk level.
    const ringPoints=[[-8.4,-7],[8.4,-7],[8.4,7],[-8.4,7],[-8.4,-7]].map(([x,z])=>v(x,.34,z));
    const ring=new THREE.Line(new THREE.BufferGeometry().setFromPoints(ringPoints),new THREE.LineBasicMaterial({color:tones[this.options.tone(unit)],transparent:true,opacity:.55}));g.add(ring);
    const beacon=this.cylinder(g,0,height+3,0,.43,.8,tones[this.options.tone(unit)]||tones.idle);beacon.castShadow=false;
    const label=document.createElement('button');label.type='button';label.className='mxf-3d-label';label.textContent=name;label.dataset.unitId=unit.id;label.setAttribute('aria-label',`查看${name}的承包商与作业票`);
    label.addEventListener('click',()=>this.options.onSelect(unit.id),{signal:this.abort.signal});this.labels.append(label);
    const anchor=v(g.position.x,(height+5)*size,g.position.z);
    g.traverse(o=>{if(o.isMesh)o.userData.unitId=unit.id;});this.world.add(g);
    return {unit,g,ring,label,anchor,beacon};
  }
  update(units) {
    this.units=units;this.roadLayout();for(const item of this.items){item.ring.geometry.dispose();item.ring.material.dispose();item.label.remove();}this.world.clear();this.items=units.map(u=>this.building(u));this.select(this.selected);this.dirty=true;
    this.host.dataset.unitCount=String(units.length);
  }
  select(id) {
    this.selected=id;for(const item of this.items){const yes=item.unit.id===id;item.label.classList.toggle('selected',yes);item.ring.material.color.set(yes?'#196d58':tones[this.options.tone(item.unit)]||tones.idle);item.ring.material.opacity=yes?1:.55;item.ring.position.y=yes?.12:0;}
    this.drawLinks();this.drawDistances();this.dirty=true;
  }
  clearDistances() {
    for(const child of this.distances.children){child.geometry.dispose();child.material.dispose();}this.distances.clear();
    for(const item of this.distanceItems)item.label.remove();this.distanceItems=[];
  }
  drawDistances() {
    this.clearDistances();if(!this.showDistances)return;
    const entries=(this.options.separation?.()||[]).filter(e=>e.mapped&&(!this.selected||e.fromId===this.selected||e.toId===this.selected)).sort((a,b)=>Number(b.status==='source_attention')-Number(a.status==='source_attention')).slice(0,this.selected?4:3);
    for(const entry of entries){
      const from=this.items.find(i=>i.unit.id===entry.fromId),to=this.items.find(i=>i.unit.id===entry.toId);if(!from||!to)continue;
      // These endpoints are symbols, not measuring baselines. Numbers are read
      // verbatim from evidence; no conversion from scene coordinates to metres.
      const a=from.g.position.clone(),b=to.g.position.clone();a.y=b.y=.7;
      const line=new THREE.Line(new THREE.BufferGeometry().setFromPoints([a,b]),new THREE.LineDashedMaterial({color:entry.status==='source_attention'?'#b34f4a':'#73887e',transparent:true,opacity:.8,dashSize:.65,gapSize:.5,depthTest:false}));line.computeLineDistances();line.renderOrder=3;this.distances.add(line);
      const label=document.createElement('button');label.type='button';label.className=`mxf-distance-label${entry.status==='source_attention'?' attention':''}`;label.dataset.separationId=entry.id;
      label.textContent=`${entry.label}${entry.status==='source_attention'?' · 待核':''}`;label.setAttribute('aria-label',`${entry.fromName}至${entry.toName}，专篇记载${entry.label}，查看间距依据`);label.title=`${entry.fromName} ↔ ${entry.toName} · 设计记载，非现场实测`;
      label.addEventListener('click',()=>this.options.onDistance?.(entry.id),{signal:this.abort.signal});this.labels.append(label);
      this.distanceItems.push({label,anchor:a.clone().lerp(b,.5).add(v(0,1,0)),entry});
    }
  }
  setDistances(value){this.showDistances=value;this.drawDistances();this.dirty=true;}
  drawLinks() {
    for(const child of this.links.children){child.geometry.dispose();child.material.dispose();}this.links.clear();
    const current=this.items.find(i=>i.unit.id===this.selected);if(!current)return;
    const related=this.options.related?.(current.unit)||[];
    for(const other of this.items.filter(i=>related.includes(i.unit.id))){const a=current.g.position,b=other.g.position,geometry=new THREE.BufferGeometry().setFromPoints([v(a.x,.8,a.z),v(a.x,.8,b.z),v(b.x,.8,b.z)]);const line=new THREE.Line(geometry,new THREE.LineDashedMaterial({color:'#348f80',dashSize:1.2,gapSize:.8}));line.computeLineDistances();this.links.add(line);}
  }
  bind() {
    const listen=(el,name,fn,opts={})=>el.addEventListener(name,fn,{...opts,signal:this.abort.signal});
    listen(this.canvas,'pointerdown',e=>{this.down={x:e.clientX,y:e.clientY,id:e.pointerId,multi:this.down!=null};});
    listen(this.canvas,'pointerup',e=>{const start=this.down;this.down=null;if(start&&!start.multi&&start.id===e.pointerId&&Math.hypot(e.clientX-start.x,e.clientY-start.y)<5&&e.button===0){const item=this.pick(e);if(item)this.options.onSelect(item.unit.id);}});
    listen(this.canvas,'pointercancel',()=>{this.down=null;});
    listen(this.canvas,'pointermove',e=>{if(this.down)return;const item=this.pick(e);this.canvas.style.cursor=item?'pointer':'grab';if(this.hover!==item?.unit.id){this.hover=item?.unit.id;this.dirty=true;}this.options.onHover?.(item?.unit,e);});
    listen(this.canvas,'pointerleave',()=>{this.hover=null;this.options.onHover?.(null);this.dirty=true;});
    listen(this.canvas,'keydown',e=>{if(!['+','=','-','0','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();if(['+','='].includes(e.key))this.zoom(1.2);else if(e.key==='-')this.zoom(1/1.2);else if(e.key==='0')this.fit();else{const delta=this.camera.position.clone().sub(this.controls.target),s=new THREE.Spherical().setFromVector3(delta);if(e.key==='ArrowLeft')s.theta+=.14;if(e.key==='ArrowRight')s.theta-=.14;if(e.key==='ArrowUp')s.phi=Math.max(.02,s.phi-.12);if(e.key==='ArrowDown')s.phi=Math.min(Math.PI*.46,s.phi+.12);this.camera.position.copy(this.controls.target).add(v().setFromSpherical(s));this.controls.update();this.dirty=true;}});
    listen(this.canvas,'webglcontextlost',e=>{e.preventDefault();this.options.onError?.('三维画面暂不可用，已切换到原示意图。');});
    this.reduced=matchMedia('(prefers-reduced-motion: reduce)');listen(this.reduced,'change',()=>{if(this.reduced.matches){this.setMotion(false);this.options.onMotion?.(false);}});
  }
  pick(e) {const r=this.canvas.getBoundingClientRect();this.pointer.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);this.ray.setFromCamera(this.pointer,this.camera);const hit=this.ray.intersectObjects(this.world.children,true).find(h=>h.object.userData.unitId);return hit?this.items.find(i=>i.unit.id===hit.object.userData.unitId):null;}
  fit(view=this.view) {this.view=view;this.controls.target.set(0,0,0);const aspect=Math.max(.2,this.host.clientWidth/Math.max(this.host.clientHeight,1)),half=Math.min(19*Math.PI/180,Math.atan(Math.tan(19*Math.PI/180)*aspect)),distance=Math.min(650,80/Math.sin(half)*1.04);this.camera.position.copy(view==='top'?v(0,1,.001):v(.58,.65,.72)).setLength(distance);this.controls.update();this.dirty=true;}
  zoom(factor) {const distance=this.camera.position.clone().sub(this.controls.target).multiplyScalar(1/factor);distance.setLength(THREE.MathUtils.clamp(distance.length(),35,650));this.camera.position.copy(this.controls.target).add(distance);this.controls.update();this.dirty=true;}
  setMotion(value) {this.motion=value&&!this.reduced.matches;this.controls.autoRotate=this.motion;this.dirty=true;}
  setLabels(value) {this.showLabels=value;this.dirty=true;}
  resize() {const {width,height}=this.host.getBoundingClientRect();if(!width||!height)return;const previous=this.camera.aspect,next=width/height,half=this.camera.fov*Math.PI/360;this.renderer.setSize(width,height);if(this.camera.position.lengthSq()>0){const before=Math.min(half,Math.atan(Math.tan(half)*previous)),after=Math.min(half,Math.atan(Math.tan(half)*next)),delta=this.camera.position.clone().sub(this.controls.target).multiplyScalar(Math.sin(before)/Math.sin(after));delta.setLength(THREE.MathUtils.clamp(delta.length(),35,650));this.camera.position.copy(this.controls.target).add(delta);}this.camera.aspect=next;this.camera.updateProjectionMatrix();this.dirty=true;}
  placeLabels() {
    const w=this.host.clientWidth,h=this.host.clientHeight,occupied=[];
    const items=this.items.slice().sort((a,b)=>Number(b.unit.id===this.selected||b.unit.id===this.hover)-Number(a.unit.id===this.selected||a.unit.id===this.hover));
    for(const item of items){const p=item.anchor.clone().project(this.camera),x=(p.x*.5+.5)*w,y=(-p.y*.5+.5)*h;const width=Math.min(160,Math.max(66,item.unit.name.length*10+20));const box={x:x-width/2,y:y-24,w:width,h:25};const focused=item.unit.id===this.selected||item.unit.id===this.hover;
      const visible=(this.showLabels||focused)&&p.z<1&&p.z>-1&&box.x>3&&box.x+box.w<w-3&&y>25&&y<h-60&&!occupied.some(o=>box.x<o.x+o.w+4&&box.x+box.w+4>o.x&&box.y<o.y+o.h+3&&box.y+box.h+3>o.y);
      item.label.hidden=!visible;if(visible){item.label.style.transform=`translate(${Math.round(box.x)}px,${Math.round(box.y)}px)`;item.label.style.width=`${width}px`;occupied.push(box);}
    }
    for(const item of this.distanceItems){
      const p=item.anchor.clone().project(this.camera),width=item.entry.status==='source_attention'?100:65,x=(p.x*.5+.5)*w-width/2,baseY=(-p.y*.5+.5)*h;
      let box=null;for(const offset of [0,24,-24,48]){const candidate={x,y:baseY+offset,w:width,h:24};if(candidate.x>3&&candidate.x+width<w-3&&candidate.y>65&&candidate.y<h-100&&!occupied.some(o=>candidate.x<o.x+o.w+4&&candidate.x+width+4>o.x&&candidate.y<o.y+o.h+3&&candidate.y+24+3>o.y)){box=candidate;break;}}
      item.label.hidden=!(box&&p.z<1&&p.z>-1);if(!item.label.hidden){item.label.style.transform=`translate(${Math.round(box.x)}px,${Math.round(box.y)}px)`;item.label.style.width=`${width}px`;occupied.push(box);}
    }
  }
  tick(time) {if(this.dead)return;this.frame=requestAnimationFrame(t=>this.tick(t));if(document.hidden||!this.host.isConnected||!this.host.getBoundingClientRect().width)return;const dt=Math.min(.1,(time-this.previousTime)/1000||.016);this.previousTime=time;this.controls.update(dt);if(!this.dirty&&!this.motion)return;this.renderer.render(this.scene,this.camera);this.placeLabels();this.dirty=false;}
  dispose() {if(this.dead)return;this.dead=true;cancelAnimationFrame(this.frame);this.abort.abort();this.controls.dispose();this.clearDistances();for(const item of this.items){item.ring.geometry.dispose();item.ring.material.dispose();}for(const child of this.links.children){child.geometry.dispose();child.material.dispose();}for(const g of this.geometries.values())g.dispose();for(const m of this.materials.values())m.dispose();this.renderer.dispose();this.renderer.forceContextLoss();this.canvas.remove();this.labels.remove();}
}
