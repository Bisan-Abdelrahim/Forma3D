const {chromium}=require(process.env.PLAYWRIGHT_PATH || 'playwright');
(async()=>{
const server=await (await import('vite')).createServer({server:{watch:null,host:'127.0.0.1',port:5283,strictPort:true,hmr:false}});await server.listen();const b=await chromium.launch({channel:'chrome',args:['--no-proxy-server','--disable-background-networking','--enable-unsafe-swiftshader']});
try{
for(const mode of process.argv.slice(2)){
const [theme,size,only]=mode.split('-'),width=Number(size)||1366;
const p=await b.newPage({viewport:{width,height:825},colorScheme:theme==='dark'?'dark':'light'});
p.on('pageerror',e=>console.log(e.message.slice(0,120)))
await p.route('**/*',route=>route.request().url().startsWith('http://127.0.0.1')?route.continue():route.abort());let fixture=false;
for(let [name,url] of Object.entries({landing:'/',login:'/login',register:'/register',forgot:'/forgot-password',reset:'/reset-password',invite:'/invitation',gallery:'/gallery',item:'/gallery/1',error:'/missing',editor:'/editor/demo',dashboard:'dashboard',projects:'projects',explore:'explore',profile:'profile',creator:'u/fixture_artist',viewer:'view/55555555-5555-4555-8555-555555555555',settings:'settings',bell:'dashboard'})){
if(only&&!only.split(',').includes(name))continue
if(url.startsWith('/'))await p.goto('http://127.0.0.1:5283'+url,{waitUntil:'domcontentloaded'})
else{
if(!fixture){await p.goto('http://127.0.0.1:5283/tests/fixtures/platform-preview.html');await p.waitForTimeout(460);await p.addStyleTag({content:'#fixture-tools{display:none!important}'});fixture=true}
await p.evaluate(path=>{history.pushState({},'',path);dispatchEvent(new PopStateEvent('popstate'))},'/'+url,{waitUntil:'domcontentloaded'})
}
await p.waitForSelector(name==='editor'?'#toolbar,.p-route-error':'#app h1,#app main,.p-route-error',{timeout:12000}).catch(()=>{});
await p.waitForTimeout(900)
if(name==='bell')await p.locator('[data-notification-bell] summary').click();
await p.waitForTimeout(300)
await p.screenshot({path:'artifacts/studio/'+theme+width+'/'+name+'.jpg',quality:86})
const snap=label=>p.screenshot({path:'artifacts/studio/'+theme+width+'/'+label+'.jpg',quality:88});
p.setDefaultTimeout(60000);p.setDefaultNavigationTimeout(60000);
if(name==='landing'&&width===1366){
 for(const [index,shape] of ['gear','owl','part'].entries()){
 await p.evaluate(i=>{const story=document.querySelector('.studio-story');scrollTo({top:story.getBoundingClientRect().top+scrollY+(story.offsetHeight-innerHeight)*(i+1)/3,behavior:'instant'})},index);
 await p.waitForTimeout(1300);
 console.log(shape,await p.locator('.studio-stage').boundingBox());await snap(shape)
 }
}
if(name==='editor'){
 await p.keyboard.press('Control+k');await p.locator('.studio-commands[open]').waitFor();
 await snap('commands');await p.keyboard.press('Escape');
}
if(name==='explore'){
 await p.getByText('Sky view',{exact:true}).click();await p.waitForSelector('.sky-caption a');await snap('sky');
 await p.getByText('Grid view',{exact:true}).click();
}
if(name==='viewer'){
 await p.getByText('Wireframe',{exact:true}).click();await snap('wire');
}
if(name==='bell'){
 await p.waitForTimeout(1130);await snap('grip');await p.waitForTimeout(630);await snap('delivery');await p.waitForTimeout(1170);await snap('unfold');await p.waitForTimeout(1100);await snap('inbox');
 await p.locator('[data-invite-accept]').click();await p.waitForSelector('[data-seal]');await p.getByRole('button',{name:'Replay delivery'}).waitFor({state:'hidden'});await p.waitForTimeout(450);await snap('accepted');
}
if(name==='settings'){
 await p.locator('.studio-settings select').first().selectOption(theme==='light'?'dark':'light');
 if(await p.locator('html').getAttribute('data-theme')===theme)throw Error('Theme failed');
 await p.locator('.studio-settings select').first().selectOption('system');
}
console.log(name,await p.evaluate(()=>[document.body.innerText.slice(0,26),document.documentElement.scrollWidth-innerWidth]))
}
await p.close()
}
}finally{await b.close();await server.close()}
})()
