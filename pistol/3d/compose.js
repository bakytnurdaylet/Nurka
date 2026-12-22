// node compose.js FRAMES_DIR FONTS_DIR audio.wav out.mp4 [t1,t2,... — только кадры-превью]
const {chromium}=require('playwright'),{spawn}=require('child_process'),fs=require('fs'),path=require('path');
const [,,DIR,FONTS,AUD,OUT,PREV]=process.argv,FPS=30;
const b64=f=>fs.readFileSync(f).toString('base64');
const font=(s,w)=>`@font-face{font-family:M;font-weight:${w};src:url(data:font/woff2;base64,${b64(`${FONTS}/montserrat-${s}-${w}-normal.woff2`)});unicode-range:${s==='cyrillic'?'U+0400-04FF':'U+0000-00FF,U+2014'}}`;
const html=`<style>${['cyrillic','latin'].flatMap(s=>[800,600].map(w=>font(s,w))).join('')}</style><canvas id=c width=1080 height=1920></canvas><span style="font:800 9px M">Жa</span><span style="font:600 9px M">Жa</span>`;
function page(){
 const g=c.getContext('2d');
 // [начало, конец, текст]; *слово* — акцент
 const CAP=[[0,1.2,'Как стреляет *пистолет?*'],[1.38,3.35,'*Пружина* в магазине подаёт патрон вверх'],[3.55,4.25,'*Затвор* отводят назад'],[4.33,5.15,'и он досылает патрон *в ствол*'],[5.28,6.46,'Вы нажимаете *на спуск*'],[6.5,7.62,'и *курок* бьёт по ударнику'],
 [7.78,8.72,'*Капсюль* вспыхивает'],[8.74,9.45,'*порох* сгорает'],[9.47,10.8,'а *газ* выталкивает пулю'],[11.05,12.2,'*Отдача* отбрасывает затвор'],[12.22,13.35,'и *гильза* вылетает'],[13.48,15.55,'Пружина возвращает затвор с *новым патроном*'],
 [15.72,17.2,'Всё это меньше чем *за секунду!*'],[17.5,18.1,'Помните:'],[18.1,20.6,'всегда считайте оружие *заряженным*']];
 // [начало, конец, точка, подпись, сдвиг x, y]
 const LAB=[[2.2,3.4,'spring','пружина',330,60],[2.3,3.4,'round','патрон',300,-150],[3.65,4.9,'slide','затвор',80,-190],[4.7,5.2,'barrel','ствол',-60,-200],[5.45,6.7,'trigger','спусковой крючок',-20,230],[6.1,6.95,'sear','шептало',-60,-330],[6.2,7.5,'hammer','курок',60,-300],[6.95,7.7,'pin','ударник',190,-250],
 [7.75,8.7,'primer','капсюль',-80,-330],[8.7,9.3,'powder','порох',60,-330],[9.6,10.35,'bullet','пуля',-120,-260],[11.2,12.0,'recoil','возвратная пружина',-160,230],[12.05,12.75,'case','гильза',260,-60],[13.6,14.85,'recoil','возвратная пружина',-160,230]];
 const cl=v=>Math.max(0,Math.min(1,v)),ez=v=>1-(1-cl(v))**3;
 window.draw=async(src,t,L)=>{
  const im=new Image();im.src=src;await im.decode();g.imageSmoothingQuality='high';g.drawImage(im,0,0,1080,1920);
  const P=k=>[L[k][0]*1080,L[k][1]*1920];
  // свечение ярких мест
  g.save();g.globalCompositeOperation='lighter';g.globalAlpha=.22;g.filter='brightness(.62) contrast(3.2) saturate(1.6) blur(26px)';g.drawImage(c,0,0);g.restore();
  // дульная вспышка
  for(const [a,b,e] of [[10.32,10.42,10.95],[16.15,16.17,16.33]]){const f=cl((t-a)/(b-a))*(1-ez((t-b)/(e-b)));if(f>0){const [x,y]=P('muzzle');g.save();g.globalCompositeOperation='lighter';const r=g.createRadialGradient(x,y,0,x,y,620);r.addColorStop(0,'rgba(255,190,90,'+.95*f+')');r.addColorStop(.25,'rgba(255,110,20,'+.5*f+')');r.addColorStop(1,'rgba(255,60,0,0)');g.fillStyle=r;g.fillRect(0,0,1080,1920);g.restore()}}
  let q=g.createLinearGradient(0,1250,0,1920);q.addColorStop(0,'rgba(3,6,14,0)');q.addColorStop(.5,'rgba(3,6,14,.72)');q.addColorStop(1,'rgba(3,6,14,.9)');g.fillStyle=q;g.fillRect(0,1250,1080,670);
  // подписи деталей
  for(const [a,b,k,txt,dx,dy] of LAB){const o=ez((t-a)/.22)*(1-cl((t-b+.15)/.15));if(o<=0||!L[k])continue;const [x,y]=P(k);if(x<-40||x>1120)continue;
   g.font='600 38px M';const w=g.measureText(txt).width+44,lx=Math.max(w/2+40,Math.min(1040-w/2,x+dx)),ly=Math.max(150,Math.min(1330,y+dy)),e=ez((t-a)/.3);
   g.globalAlpha=o;g.strokeStyle='#fff';g.lineWidth=3;g.beginPath();g.moveTo(x,y);g.lineTo(x+(lx-x)*e,y+(ly-y)*e);g.stroke();g.beginPath();g.arc(x,y,9,0,7);g.fillStyle='#ffc53d';g.fill();g.stroke();
   g.beginPath();g.roundRect(lx-w/2,ly-34,w,68,16);g.fillStyle='rgba(9,14,26,.88)';g.fill();g.strokeStyle='rgba(255,255,255,.55)';g.lineWidth=2;g.stroke();g.fillStyle='#fff';g.textAlign='center';g.textBaseline='middle';g.fillText(txt,lx,ly+2);g.globalAlpha=1}
  // субтитры
  const s=CAP.find(s=>t>=s[0]-.05&&t<s[1]+.12);
  if(s){const e=ez((t-s[0]+.05)/.16);let hot=false;const words=s[2].split(' ').map(w=>{if(w[0]==='*'){hot=true;w=w.slice(1)}const h=hot;if(w.endsWith('*')){hot=false;w=w.slice(0,-1)}return{w,h}});
   g.save();g.translate(540,1510);g.scale(.88+.12*e,.88+.12*e);g.globalAlpha=e;g.font='800 74px M';g.textAlign='left';g.textBaseline='middle';const sp=g.measureText(' ').width,ls=[[]];let W=0;
   for(const w of words){w.l=g.measureText(w.w).width;if(W+w.l>900&&ls.at(-1).length){ls.push([]);W=0}ls.at(-1).push(w);W+=w.l+sp}
   ls.forEach((l,i)=>{let x=-(l.reduce((a,w)=>a+w.l+sp,-sp))/2;const y=(i-(ls.length-1)/2)*92;for(const w of l){g.lineJoin='round';g.lineWidth=14;g.strokeStyle='rgba(4,7,15,.95)';g.strokeText(w.w,x,y);g.fillStyle=w.h?'#ffc53d':'#fff';g.fillText(w.w,x,y);x+=w.l+sp}});g.restore()}
  const f=cl((t-20.25)/.35);if(f){g.fillStyle='rgba(0,0,0,'+f+')';g.fillRect(0,0,1080,1920)}
  return c.toDataURL('image/jpeg',.95).split(',')[1]}}
(async()=>{const L=JSON.parse(fs.readFileSync(DIR+'/labels.json'));const b=await chromium.launch();
 const mk=async()=>{const p=await b.newPage();await p.setContent(html);await p.evaluate(()=>document.fonts.ready);await p.evaluate(`(${page})()`);return p};
 const shot=(p,f)=>p.evaluate(([s,t,l])=>draw(s,t,l),['data:image/jpeg;base64,'+b64(`${DIR}/${String(f).padStart(4,'0')}.jpg`),f/FPS,L[f]]);
 if(PREV){const p=await mk();for(const t of PREV.split(',')){const f=Math.floor(t*FPS);fs.writeFileSync(`${OUT}_${String(f).padStart(4,'0')}.jpg`,Buffer.from(await shot(p,f),'base64'))}}
 else{const ps=await Promise.all([1,2,3].map(mk));const ff=spawn('ffmpeg',['-y','-v','error','-f','image2pipe','-c:v','mjpeg','-framerate',''+FPS,'-i','-','-i',AUD,'-c:v','libx264','-preset','medium','-crf','17','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-shortest','-movflags','+faststart',OUT],{stdio:['pipe','inherit','inherit']});
  for(let f=0;f<L.length;f+=3)for(const r of await Promise.all(ps.map((p,i)=>f+i<L.length?shot(p,f+i):null)))if(r&&!ff.stdin.write(Buffer.from(r,'base64')))await new Promise(k=>ff.stdin.once('drain',k));
  ff.stdin.end();await new Promise(k=>ff.on('close',k))}
 await b.close()})();
