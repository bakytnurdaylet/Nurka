// node render.js [voice.mp3]  — с озвучкой длительности сцен растягиваются под длину записи
// node render.js --stills     — по одному кадру на сцену
const {chromium}=require('playwright'),{spawn,execFileSync}=require('child_process'),fs=require('fs');
const S=require('./scenes.json'),FPS=30,arg=process.argv[2];
(async()=>{
 const voice=arg&&arg!=='--stills'?arg:null;
 let total=S.reduce((a,s)=>a+s.sec,0);
 if(voice){const len=+execFileSync('ffprobe',['-v','error','-show_entries','format=duration','-of','csv=p=0',voice]);S.forEach(s=>s.sec*=len/total);total=len}
 const b=await chromium.launch(),p=await b.newPage();
 await p.goto('file://'+__dirname+'/anim.html');await p.evaluate(j=>init(j),S);
 const shot=(t,type)=>p.evaluate(([t,type])=>{render(t);return c.toDataURL(type,.92).split(',')[1]},[t,type]);
 if(arg==='--stills'){let a=0;for(const[i,s]of S.entries()){fs.writeFileSync(`still${i}.png`,Buffer.from(await shot(a+s.sec*(s.id==='fire'?.6:.75),'image/png'),'base64'));a+=s.sec}}
 else{const ff=spawn('ffmpeg',['-y','-v','error','-f','image2pipe','-framerate',String(FPS),'-i','-',...(voice?['-i',voice,'-c:a','aac','-shortest']:[]),'-c:v','libx264','-pix_fmt','yuv420p','-crf','20','pistol.mp4'],{stdio:['pipe','inherit','inherit']});
  for(let f=0;f<total*FPS;f++){if(!ff.stdin.write(Buffer.from(await shot(f/FPS,'image/jpeg'),'base64')))await new Promise(r=>ff.stdin.once('drain',r))}
  ff.stdin.end();await new Promise((r,j)=>ff.on('close',code=>code?j(code):r()))}
 await b.close();
})();
