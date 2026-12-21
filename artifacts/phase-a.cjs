const {chromium}=require(process.env.PLAYWRIGHT_PATH || 'playwright');
(async()=>{
const server=await (await import('vite')).createServer({server:{watch:null,host:'127.0.0.1',port:5297,strictPort:true,hmr:false}});await server.listen();const b=await chromium.launch({channel:'chrome',args:['--no-proxy-server','--disable-background-networking','--enable-unsafe-swiftshader']});
try{
for(const mode of process.argv.slice(2)){
const [theme,size,only]=mode.split('-'),width=Number(size)||1366;
const p=await b.newPage({viewport:{width,height:825},colorScheme:theme==='dark'?'dark':'light'});
p.on('pageerror',e=>console.log(e.message.slice(0,120)))
await p.route('**/*',route=>route.request().url().startsWith('http://127.0.0.1')?route.continue():route.abort());let fixture=false;
for(let [name,url] of Object.entries({landing:'/',login:'/login',register:'/register',forgot:'/forgot-password',reset:'/reset-password',invite:'/invitation',gallery:'/gallery',item:'/gallery/1',error:'/missing',editor:'/editor/demo',dashboard:'dashboard',projects:'projects',explore:'explore',profile:'profile',creator:'u/fixture_artist',viewer:'view/55555555-5555-4555-8555-555555555555',settings:'settings',bell:'dashboard'})){
if(only&&!only.split(',').includes(name))continue
if(url.startsWith('/'))await p.goto('http://127.0.0.1:5297'+url,{waitUntil:'domcontentloaded'})
else{
if(!fixture){await p.goto('http://127.0.0.1:5297/tests/fixtures/platform-preview.html');await p.waitForTimeout(460);await p.addStyleTag({content:'#fixture-tools{display:none!important}'});fixture=true}
await p.evaluate(path=>{history.pushState({},'',path);dispatchEvent(new PopStateEvent('popstate'))},'/'+url,{waitUntil:'domcontentloaded'})
}
await p.waitForSelector(name==='editor'?'#toolbar,.p-route-error':'#app h1,#app main,.p-route-error',{timeout:12000}).catch(()=>{});
await p.waitForTimeout(675)
if(name==='bell')await p.locator('[data-notification-bell] summary').click();
await p.waitForTimeout(300)
await p.screenshot({path:'artifacts/phase-a/'+process.env.PASS+'/'+theme+width+'/'+name+'.jpg',quality:86})
const snap=label=>p.screenshot({path:'artifacts/phase-a/'+process.env.PASS+'/'+theme+width+'/'+label+'.jpg',quality:88});
p.setDefaultTimeout(60000);p.setDefaultNavigationTimeout(60000);
if(name==='landing'){
 if(process.env.PASS==='after'){
 await p.locator('.appearance button[aria-pressed=false]').first().click();
 await p.reload({waitUntil:'domcontentloaded'});
 await p.waitForTimeout(550);
 if(await p.evaluate(()=>document.documentElement.dataset.theme)===theme)throw Error('Theme reset');
 await p.locator('.appearance button[aria-pressed=false]').first().click();
 await p.evaluate(()=>scrollTo(0,innerHeight*.46));await p.waitForTimeout(980);await snap('transition');
 }
 for(const [index,shape] of ['gear','owl','part'].entries()){
 await p.evaluate(i=>{document.querySelectorAll('.studio-story>section')[i+1].scrollIntoView({behavior:'instant'})},index);
 await p.waitForTimeout(1300);
 console.log(shape,await p.locator('.studio-stage').boundingBox());await snap(shape)
 }
}
console.log(name,await p.evaluate(()=>[document.body.innerText.slice(0,26),document.documentElement.scrollWidth-innerWidth]))
}
await p.close()
}
}finally{await b.close();await server.close()}
})()
