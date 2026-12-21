const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
(async()=>{
 const server=await (await import('vite')).createServer({server:{host:'127.0.0.1',port:5292,strictPort:true,hmr:false,watch:null}});
 await server.listen();
 const browser=await chromium.launch({channel:'chrome'});
 try{
 for(const theme of process.argv.slice(2)){
 const width=theme==='mobile'?390:1280;
 const p=await browser.newPage({colorScheme:theme==='dark'||theme==='scene'?'dark':'light',viewport:{width,height:810}});
 p.setDefaultTimeout(12000);
 p.on('pageerror',e=>console.log('ERROR',e.message));
 if(theme==='scene')await p.route('**/platform-preview.js*',async route=>{
 const source=await route.fetch();
 const code=(await source.text()).replace("return{success:true};},","return{success:true,project_id:projects[0].id};},").replace('const router=new Router','projects[0].scene_path="fixture-scene";const router=new Router');
 await route.fulfill({response:source,body:code});
 });
 await p.goto('http://127.0.0.1:5292/tests/fixtures/platform-preview.html',{timeout:60000});
 await p.addStyleTag({content:'#fixture-tools{display:none!important}'});
 const bell=p.locator('[data-notification-bell] summary');
 await p.locator('[data-invite-accept]').waitFor({state:'attached'});
 await bell.click();
 const shot=async label=>p.screenshot({path:'artifacts/owl/'+theme+'-'+label+'.png'});
 const start=Date.now();
 for(const [t,label] of [[330,'indicator'],[1010,'formation'],[1870,'flight'],[3000,'pickup'],[4380,'carry'],[5700,'release']]){
 await p.waitForTimeout(Math.max(0,t-(Date.now()-start)));await shot(label)
 }
 const seal=p.getByRole('button',{name:'Break seal and open invitation'});
 await p.locator('[data-step=sealed]').waitFor();await shot('seal');await seal.click();
 await p.waitForTimeout(470);await shot('opening');await p.waitForTimeout(1240);await shot('blueprint');
 await p.locator('[data-step=ready]').waitFor();await p.waitForTimeout(550);await shot('dialog');
 await p.getByText('Replay delivery',{exact:true}).click();await p.getByText('Skip',{exact:true}).click();
 await p.locator('[data-invite-accept]').click();await p.waitForSelector('[data-seal]');if(theme==='scene'){
 await p.waitForSelector('.post-viewer canvas');
 const box=await p.locator('.post-viewer canvas').boundingBox(),message=await p.locator('[data-inbox-status]').boundingBox();
 if(box.y<message.y+message.height)throw Error('Preview overlaps status');
 await p.waitForTimeout(450);await shot('wire');await p.waitForTimeout(800);
 }else await p.waitForTimeout(820);
 await shot('accepted');
 await p.keyboard.press('Escape');await p.locator('dialog.owl-post').waitFor({state:'hidden'});
 await p.emulateMedia({reducedMotion:'reduce'});
 await p.goto('http://127.0.0.1:5292/tests/fixtures/platform-preview.html',{timeout:60000});
 await p.addStyleTag({content:'#fixture-tools{display:none!important}'});
 await p.waitForSelector('[data-invite-accept]',{state:'attached'});
 await bell.click();await p.locator('[data-invite-decline]').waitFor({state:'visible'});
 if(await p.locator('.owl-post[open]').count())throw Error('Reduced motion played');
 await p.locator('[data-invite-decline]').click();await p.getByText('Invitation declined.').waitFor();
 console.log(theme,'pass');await p.close()
 }
 }finally{await browser.close();await server.close()}
})()
