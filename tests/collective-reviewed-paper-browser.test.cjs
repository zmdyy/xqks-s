'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const server=http.createServer((req,res)=>{
 const pathname=new URL(req.url,'http://127.0.0.1').pathname;
 const file=path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
 if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return res.writeHead(404).end();
 res.setHeader('Content-Type',({'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.json':'application/json'}[path.extname(file)]||'application/octet-stream'));
 fs.createReadStream(file).pipe(res);
});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:process.env.CHROMIUM_ARGS?JSON.parse(process.env.CHROMIUM_ARGS):['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const page=await browser.newPage({viewport:{width:1390,height:920}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  await page.evaluate(()=>dataStartupPromise);
  await page.waitForFunction(()=>!!window.pdfjsLib);
  await page.addScriptTag({url:'/jspdf.umd.min.js'});
  await page.evaluate(()=>{
   function pdf(id,color){
    const doc=new jspdf.jsPDF();
    doc.setFillColor(color);doc.rect(50,110,35,40,'F');
    return {id,fileName:id+'.pdf',fileData:new Uint8Array(doc.output('arraybuffer'))};
   }
   const physics=pdf('physics','#ff0000'),math=pdf('math','#0000ff'),old=pdf('old','#00ff00');
   const region={page:1,x:.1,y:.1,w:.45,h:.70};
   const rec=(p,scoreColumns,extra={})=>({fileId:p.id,fileName:p.fileName,scoreColumns,confirmed:true,regions:[region],...extra});
   const active={id:'now',uploadedPdfs:[physics,math],notebookCropReviews:{
     '["物理","14"]':rec(physics,['14(1-3)','14(4-6)']),
     '["物理","8"]':rec(physics,['8、9题']),
     '["物理","9"]':rec(physics,['8、9题'],{regions:[{...region,x:.55,w:.30}]}),
     '["数学","14"]':rec(math,['14(1-3)']),
     '["物理","15"]':rec(physics,['15'],{confirmed:false})
   }};
   const past={id:'past',uploadedPdfs:[old],notebookCropReviews:{'["物理","14"]':rec(old,['14(1-3)'])}};
   DataPool.batches=[active,past];
   DataPool.currentBatchId='past';
   window.showTestCell=(name,subject='物理',batchId='now',abnormal=true)=>{
    const student={row:{},name:'样本甲',className:'04班',rate:0,score:0};
    const q={title:name.replace(/_/g,''),scoreHeader:subject+'_'+name+'（2分）',students:[student]};
    collectiveHeatmapContext={batchId,subjectName:subject,threshold:.6,rows:[{label:'全班'}],
      questions:[{q,label:name+'题',cells:[{avgRate:0,qStudents:[student]}],commonEntry:abnormal?{}:null}]};
    showCollectiveHeatmapCellDetail(0,0);
   };
   window.colorOf=canvas=>{
    const strips=[...canvas.closest('button').querySelectorAll('canvas')];
    let y=Math.floor(strips.reduce((sum,strip)=>sum+strip.height,0)/2);
    for(const strip of strips){
     if(y<strip.height)return Array.from(strip.getContext('2d')
      .getImageData(Math.floor(strip.width/2),y,1,1).data).slice(0,3);
     y-=strip.height;
    }
   };
  });
  const modal=page.locator('#studentListModal'),images=modal.locator('.collective-reviewed-paper canvas');
  const gallery=modal.locator('.collective-reviewed-paper-gallery');
  const open=(...args)=>page.evaluate(args=>window.showTestCell(...args),args);
  await open('14(1-3)');
  await images.first().waitFor();
  assert.deepEqual(await images.first().evaluate(img=>window.colorOf(img)),[255,0,0]);
  const previewSize=await images.first().evaluate(canvas=>({pixels:canvas.width,css:canvas.clientWidth}));
  assert.ok(previewSize.css>=960,'the default preview fills the wider desktop modal');
  assert.equal(await modal.getByRole('button',{name:'125%',exact:true}).getAttribute('aria-pressed'),'true');
  assert.ok(await gallery.evaluate(el=>el.scrollWidth===el.clientWidth),'125% fits without horizontal scrolling');
  assert.ok(previewSize.pixels>=2*previewSize.css,'render the PDF crop at high pixel density');
  assert.ok(await modal.getByText('样本甲').isVisible());
  const zoom=modal.getByRole('group',{name:'题图缩放'});
  for(const percent of [100,150,200]){
   const control=zoom.getByRole('button',{name:percent+'%',exact:true});
   await control.click();
   await page.waitForFunction(value=>document.querySelector('.collective-paper-zoom [aria-pressed="true"]')?.textContent===value+'%',percent);
   const size=await images.first().evaluate(canvas=>({pixels:canvas.width,css:canvas.clientWidth}));
   assert.ok(Math.abs(size.css/previewSize.css-percent/125)<.02,'increase on-screen size at the selected zoom');
   assert.ok(Math.abs(size.pixels/previewSize.pixels-percent/125)<.02,'render more source PDF pixels at the selected zoom');
  }
  assert.ok(await images.count()>1,'long crops retain scale by rendering strips');
  assert.ok(await images.evaluateAll(strips=>strips.every(s=>s.width<=4096&&s.height<=4096)));
  const scroll=await gallery.evaluate(el=>{
   el.scrollTo(300,300);
   return {left:el.scrollLeft,top:el.scrollTop,horizontal:el.scrollWidth>el.clientWidth,vertical:el.scrollHeight>el.clientHeight};
  });
  assert.ok(scroll.horizontal&&scroll.vertical&&scroll.left>0&&scroll.top>0);
  await modal.getByRole('button',{name:'缩小原题图'}).evaluate(button=>button.click());
  await page.waitForFunction(()=>document.querySelector('.collective-paper-zoom [aria-pressed="true"]')?.textContent==='125%');
  assert.ok(await gallery.evaluate(el=>el.scrollWidth===el.clientWidth));
  await modal.locator('summary').click();
  assert.equal(await images.first().isVisible(),false);

  await open('14(1-3)','数学','now',false);
  await images.first().waitFor();
  assert.deepEqual(await images.first().evaluate(img=>window.colorOf(img)),[0,0,255]);
  assert.ok(await modal.getByText(/没有识别到异常学生/).isVisible());
  await open('8、9题');
  await modal.getByText('原卷切题（2 段）').waitFor();
  assert.equal(await modal.locator('.collective-reviewed-paper-image').count(),2);

  await open('15');
  await modal.getByText(/暂无已确认的切题/).waitFor();
  assert.equal(await images.count(),0);
  assert.ok(await modal.getByText('样本甲').isVisible());

  // A render finishing after another cell opens must never replace the newly opened question.
  await page.evaluate(()=>{
   const original=window.notebookRenderReviewedCrops;
   window.notebookRenderReviewedCrops=(item,width)=>item.batchId==='past'
     ?new Promise(resolve=>{window.finishOld=()=>original(item,width).then(resolve);})
     :original(item,width);
   window.showTestCell('14(1-3)','物理','past');
   window.showTestCell('14(1-3)','数学','now');
  });
  await images.first().waitFor();
  await page.evaluate(()=>window.finishOld());
  assert.deepEqual(await images.first().evaluate(img=>window.colorOf(img)),[0,0,255]);
  await page.setViewportSize({width:390,height:720});
  assert.ok(await images.first().evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
  assert.ok(await gallery.evaluate(el=>el.scrollWidth===el.clientWidth),'125% also fits a narrow screen');
  assert.deepEqual(errors,[]);
  console.log('PASS: confirmed PDF crops in the anomaly dialog, batch/subject/shared matching, zoom and asynchronous switching');
 }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;server.close();});
