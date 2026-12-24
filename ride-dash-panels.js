/* RIDE DASH: on-device prefecture outline and 5-minute elevation trend. */
(function(root) {
  'use strict';
  const W=180,H=200,PAD=15,WINDOW_MS=300000,MAX_GAP_MS=20000;
  const finite=Number.isFinite;
  function bbox(r) {
    let b=[Infinity,Infinity,-Infinity,-Infinity];
    for(const q of r){b[0]=Math.min(b[0],q[0]);b[1]=Math.min(b[1],q[1]);b[2]=Math.max(b[2],q[0]);b[3]=Math.max(b[3],q[1]);}
    return b;
  }
  function union(boxes){return boxes.reduce((a,b)=>[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])],[Infinity,Infinity,-Infinity,-Infinity]);}
  function within(b,x,y,pad=0){return x>=b[0]-pad&&x<=b[2]+pad&&y>=b[1]-pad&&y<=b[3]+pad;}
  function inRing(x,y,ring){
    let inside=false;
    for(let i=0,j=ring.length-1;i<ring.length;j=i++){
      const a=ring[i],b=ring[j];
      if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])inside=!inside;
    }
    return inside;
  }
  function contains(poly,lon,lat){
    return within(poly.b,lon,lat)&&inRing(lon,lat,poly.r[0])&&!poly.r.slice(1).some(r=>inRing(lon,lat,r));
  }
  function distanceToRing(lon,lat,r){
    const c=Math.cos(lat*Math.PI/180),x=lon*c;
    let best=Infinity;
    for(let i=1;i<r.length;i++){
      const ax=r[i-1][0]*c,ay=r[i-1][1],dx=r[i][0]*c-ax,dy=r[i][1]-ay;
      const t=(dx||dy)?Math.max(0,Math.min(1,((x-ax)*dx+(lat-ay)*dy)/(dx*dx+dy*dy))):0;
      best=Math.min(best,Math.hypot(x-ax-t*dx,lat-ay-t*dy));
    }
    return best*111000;
  }
  function makePrefectures(input) {
    return input.map(f=>{
      const p=f.polygons.map(r=>({r,b:bbox(r[0])}));
      return {name:f.name,p,b:union(p.map(q=>q.b))};
    });
  }
  function locate(prefectures,lon,lat,accuracy){
    if(!finite(lon)||!finite(lat))return null;
    let nearest=null,best=Infinity;
    // Boundaries are simplified. A tightly limited nearest-shore fallback
    // covers small GPS and coastline errors without claiming locations at sea.
    const tolerance=Math.max(350,Math.min(1000,finite(accuracy)?accuracy+350:350));
    const pad=tolerance/Math.max(55000,111000*Math.cos(lat*Math.PI/180));
    for(const f of prefectures){
      if(!within(f.b,lon,lat,pad))continue;
      for(const p of f.p){
        if(!within(p.b,lon,lat,pad))continue;
        if(contains(p,lon,lat))return {f,p};
        const d=distanceToRing(lon,lat,p.r[0]);
        if(d<best&&d<=tolerance){best=d;nearest={f,p};}
      }
    }
    return nearest;
  }
  function extentGroup(f,p){
    // The mainland map for Tokyo must not shrink to a speck because of
    // remote Pacific islands. Show the relevant land group for that case.
    const main=f.p[0], span=b=>Math.max(b[2]-b[0],b[3]-b[1]);
    if(f.name!=='東京都'||span(f.b)<4*span(main.b))return f.p;
    const center=b=>[(b[0]+b[2])/2,(b[1]+b[3])/2];
    const cp=center(p.b), radius=Math.max(.35,span(main.b)*1.3);
    return f.p.filter(q=>{let cq=center(q.b);return Math.hypot(cq[0]-cp[0],cq[1]-cp[1])<=radius;});
  }
  function mapProjection(group,lon,lat){
    let b=union(group.map(q=>q.b));
    b=[Math.min(b[0],lon),Math.min(b[1],lat),Math.max(b[2],lon),Math.max(b[3],lat)];
    const centerLat=(b[1]+b[3])/2,c=Math.cos(centerLat*Math.PI/180);
    const dx=Math.max((b[2]-b[0])*c,1e-6),dy=Math.max(b[3]-b[1],1e-6);
    const s=Math.min((W-2*PAD)/dx,(H-2*PAD)/dy);
    return (x,y)=>[W/2+(x-(b[0]+b[2])/2)*c*s,H/2-(y-centerLat)*s];
  }
  function fmt(v){return (+v.toFixed(2)).toString();}
  function outlinePath(group,project){
    return group.flatMap(p=>p.r.map(r=>r.map((q,i)=>{let xy=project(q[0],q[1]);return (i===0?'M':'L')+fmt(xy[0])+','+fmt(xy[1]);}).join('')+'Z')).join('');
  }
  function headingLine(x,y,heading,speed){
    if(!finite(heading)||!finite(speed)||speed<1)return null;
    const a=heading*Math.PI/180,len=22;
    return [x+Math.sin(a)*len,y-Math.cos(a)*len];
  }
  function plotData(samples,now){
    const start=now-WINDOW_MS;
    const points=samples.filter(p=>p.t>=start&&p.t<=now&&finite(p.y));
    if(!points.length)return {d:'',last:null};
    let min=Math.min(...points.map(p=>p.y)),max=Math.max(...points.map(p=>p.y));
    const span=Math.max(30,(max-min)*1.18),mid=(max+min)/2;
    const xy=p=>[8+(p.t-start)/WINDOW_MS*184,50-(p.y-mid)/span*74];
    let d='',prev=null;
    for(const p of points){const [x,y]=xy(p);d+=(prev&&p.t-prev.t<=MAX_GAP_MS?'L':'M')+fmt(x)+','+fmt(y);prev=p;}
    return {d,last:now-points[points.length-1].t<=MAX_GAP_MS?xy(points[points.length-1]):null};
  }
  function ElevationHistory(){
    this.samples=[];this.filtered=null;this.lastTime=null;this.lastValid=false;
  }
  ElevationHistory.prototype.add=function(alt,t){
    if(!finite(t))return;
    if(!finite(alt)){this.lastValid=false;return;}
    const dt=this.lastTime===null?0:t-this.lastTime;
    if(dt<0)return; // ignore out-of-order GPS readings
    if(this.filtered===null||dt>MAX_GAP_MS)this.filtered=alt;
    else if(Math.abs(alt-this.filtered)>0.7)this.filtered+=(alt-this.filtered)*(1-Math.exp(-Math.max(dt,0)/7500));
    this.lastTime=t;this.lastValid=true;
    // Keep one sample per 2 seconds while allowing the most recent point
    // to update between samples. No synthetic pre-launch history.
    const a=this.samples,last=a[a.length-1];
    const p={t,y:this.filtered};
    if(last&&t-last.t<2000&&last.bucket===Math.floor(t/2000)){p.bucket=last.bucket;a[a.length-1]=p;}
    else{p.bucket=Math.floor(t/2000);a.push(p);}
    this.trim(t);
  };
  ElevationHistory.prototype.trim=function(now){while(this.samples.length&&this.samples[0].t<now-WINDOW_MS)this.samples.shift();};
  ElevationHistory.prototype.invalidate=function(){this.lastValid=false;};
  // Export pure functions for deterministic tests without browser APIs.
  const core={makePrefectures,locate,extentGroup,mapProjection,outlinePath,headingLine,plotData,ElevationHistory};
  if(typeof module!=='undefined'&&module.exports){module.exports=core;return;}
  const doc=root.document;
  const map=doc.getElementById('prefMap'),graph=doc.getElementById('elevPlot');
  if(!map||!graph)return;
  const boundary=doc.getElementById('prefOutline'),marker=doc.getElementById('prefMarker'),course=doc.getElementById('prefCourse');
  const curve=doc.getElementById('elevLine'),end=doc.getElementById('elevMarker');
  const prefectures=makePrefectures(root.RD_PREFECTURES||[]);
  const history=new ElevationHistory();
  let lastMapTs=null, lastPref=null,lastGroup=null,lastProject=null;
  function hide(e){e.setAttribute('visibility','hidden');}
  function show(e){e.setAttribute('visibility','visible');}
  function clearMap(){hide(marker);hide(course);}
  function drawMap(coords,ts){
    const {latitude:lat,longitude:lon,heading,speed,accuracy}=coords;
    const result=locate(prefectures,lon,lat,accuracy);
    if(!result){boundary.setAttribute('d','');map.removeAttribute('aria-label');clearMap();lastPref=null;lastGroup=null;lastProject=null;return;}
    const {f,p}=result,group=extentGroup(f,p);
    const key=group.map(q=>f.p.indexOf(q)).join(',');
    if(lastPref!==f||lastGroup!==key||!lastProject){
      lastProject=mapProjection(group,lon,lat);
      boundary.setAttribute('d',outlinePath(group,lastProject));
      map.setAttribute('aria-label',f.name+'の輪郭と現在地');
      lastPref=f;lastGroup=key;
    }
    let [x,y]=lastProject(lon,lat);
    if(x<5||x>W-5||y<5||y>H-5){lastProject=mapProjection(group,lon,lat);boundary.setAttribute('d',outlinePath(group,lastProject));[x,y]=lastProject(lon,lat);}
    marker.setAttribute('cx',fmt(x));marker.setAttribute('cy',fmt(y));show(marker);
    const tip=headingLine(x,y,heading,speed);
    if(tip){course.setAttribute('x1',fmt(x));course.setAttribute('y1',fmt(y));course.setAttribute('x2',fmt(tip[0]));course.setAttribute('y2',fmt(tip[1]));show(course);}else hide(course);
    lastMapTs=ts;
  }
  function drawGraph(now){
    history.trim(now);
    const {d,last}=plotData(history.samples,now);curve.setAttribute('d',d);
    if(last&&history.lastValid){end.setAttribute('cx',fmt(last[0]));end.setAttribute('cy',fmt(last[1]));show(end);}else hide(end);
  }
  root.RideDashPanels={
    update(coords,t){const now=Date.now();const ts=finite(t)?Math.min(t,now):now;drawMap(coords,ts);history.add(coords.altitude,ts);drawGraph(now);},
    unavailable(){clearMap();history.invalidate();drawGraph(Date.now());}
  };
  root.setInterval(()=>{const now=Date.now();if(lastMapTs!==null&&now-lastMapTs>15000)clearMap();drawGraph(now);},1000);
})(typeof window!=='undefined'?window:globalThis);
