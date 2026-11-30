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
   window.colorOf=async img=>{
    await img.decode();const canvas=document.createElement('canvas');canvas.width=1;canvas.height=1;
    const ctx=canvas.getContext('2d');ctx.drawImage(img,Math.floor(img.naturalWidth/2),Math.floor(img.naturalHeight/2),1,1,0,0,1,1);
    return Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3);
   };
  });
  const modal=page.locator('#studentListModal'),images=modal.locator('.collective-reviewed-paper img');
  const open=(...args)=>page.evaluate(args=>window.showTestCell(...args),args);
  await open('14(1-3)');
  await images.first().waitFor();
  assert.deepEqual(await images.first().evaluate(img=>window.colorOf(img)),[255,0,0]);
  const previewSize=await images.first().evaluate(img=>({pixels:img.naturalWidth,css:img.clientWidth}));
  assert.ok(previewSize.css>=600,'the default preview uses the width of the modal');
  assert.ok(previewSize.pixels>=2*previewSize.css,'render the PDF crop at high pixel density');
  assert.ok(await images.first().evaluate(img=>img.naturalHeight<=4096),'bound large crop canvases');

  assert.ok(await modal.getByText('样本甲').isVisible());
  const zoom=modal.getByRole('button',{name:'放大原题图'});
  const height=await images.first().evaluate(i=>i.getBoundingClientRect().height);
  await zoom.click();
  assert.equal(await modal.getByRole('button',{name:'缩小原题图'}).getAttribute('aria-pressed'),'true');
  assert.ok(await images.first().evaluate(i=>i.getBoundingClientRect().height)>height);
  await modal.locator('summary').click();
  assert.equal(await images.first().isVisible(),false);

  await open('14(1-3)','数学','now',false);
  await images.first().waitFor();
  assert.deepEqual(await images.first().evaluate(img=>window.colorOf(img)),[0,0,255]);
  assert.ok(await modal.getByText(/没有识别到异常学生/).isVisible());
  await open('8、9题');
  await modal.getByText('原卷切题（2 段）').waitFor();
  assert.equal(await images.count(),2);

  await open('15');
  await modal.getByText(/暂无已确认的切题/).waitFor();
  assert.equal(await images.count(),0);
  assert.ok(await modal.getByText('样本甲').isVisible());

  // A render finishing after another cell opens must never replace the newly opened question.
  await page.evaluate(()=>{
   const original=window.notebookReviewedSnapshots;
   window.notebookReviewedSnapshots=item=>item.batchId==='past'
     ?new Promise(resolve=>{window.finishOld=()=>original(item).then(resolve);})
     :original(item);
   window.showTestCell('14(1-3)','物理','past');
   window.showTestCell('14(1-3)','数学','now');
  });
  await images.first().waitFor();
  await page.evaluate(()=>window.finishOld());
  assert.deepEqual(await images.first().evaluate(img=>window.colorOf(img)),[0,0,255]);
  await page.setViewportSize({width:390,height:720});
  assert.ok(await images.first().evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
  assert.deepEqual(errors,[]);
  console.log('PASS: confirmed PDF crops in the anomaly dialog, batch/subject/shared matching, zoom and asynchronous switching');
 }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;server.close();});
