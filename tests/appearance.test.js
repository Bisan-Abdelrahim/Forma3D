import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolveTheme, themeKey} from '../src/components/Theme.js';
import {refinePage} from '../src/pages/ExplorePage.js';

test('first paint and navigation share a preference key and saved mode wins',()=>{
  assert.ok(readFileSync(new URL('../index.html',import.meta.url),'utf8').includes(themeKey));
  for(const dark of [true,false]){
    for(const mode of ['light','dark']) assert.equal(resolveTheme(mode,dark),mode);
    for(const mode of [null,undefined,'invalid']) assert.equal(resolveTheme(mode,dark),dark?'dark':'light');
  }
});

test('Explore refinements leave server ordering and pagination intact',()=>{
  const rows=Array.from({length:25},(_,i)=>({name:String(100-i),category:i%2?'A':'B'}));
  const before=structuredClone(rows);
  const results=refinePage(rows,'B','name');
  assert.equal(results.length,12);
  assert.equal(results[0].name,'100');
  assert.ok(!results.includes(rows[24]));
  assert.deepEqual(rows,before);
  assert.deepEqual(refinePage(rows,'','feed'),rows.slice(0,24));
});

function luminance(hex){
  const [r,g,b]=hex.match(/../g).map(pair=>Number.parseInt(pair,16)/255)
    .map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
  return .2126*r+.7152*g+.0722*b;
}
test('core theme text and button pairs meet 4.5:1 contrast',()=>{
  const css=readFileSync(new URL('../src/styles/appearance.css',import.meta.url),'utf8');
  for(const selector of [':root[data-theme]',':root[data-theme=dark]']){
    const block=css.split(selector+' {')[1].split('}')[0];
    const tokens=Object.fromEntries([...block.matchAll(/--([\w-]+):#([a-f0-9]+);/g)].map(([,key,hex])=>
      [key,luminance(hex.length===3?hex.replace(/./g,'$&$&'):hex)]));
    for(const [fg,bg] of [['p-text','p-bg'],['p-muted','p-panel'],['p-muted','p-bg'],['p-accent','p-panel'],['on-accent','p-accent'],['p-danger','field']]){
      const [low,high]=[tokens[fg],tokens[bg]].sort((a,b)=>a-b);
      assert.ok((high+.05)/(low+.05)>=4.5,selector+' '+fg+' on '+bg);
    }
  }
});
