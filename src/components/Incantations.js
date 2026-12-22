import {update,studio} from './Studio.js';

export function commands(root,signal){
 const toolbar=root.querySelector('#toolbar');
 if(!toolbar)return;
 const dialog=document.createElement('dialog');
 dialog.className='studio-commands studio-glass';
 dialog.innerHTML='<h2>Incantations</h2><input type="search" aria-label="Find a command" placeholder="Find a command"><div></div>';
 root.append(dialog);
 const input=dialog.querySelector('input'),list=dialog.querySelector('div');
 const actions=[
 ['Ask Formi','ai-instruction'],['Add cube','add-cube'],['Add sphere','add-sphere'],
 ['Add cylinder','add-cylinder'],['Frame selection','frame-selected'],['Undo','undo'],['Redo','redo'],['Export STL','export-stl'],['Toggle focus mode','focus']
 ];
 function filter(){
 list.replaceChildren();
 for(const [name,id] of actions){
 if(!name.toLowerCase().includes(input.value.toLowerCase()))continue;
 const target=root.querySelector('#'+id);
 if(id!=='focus'&&(!target||target.disabled))continue;
 const button=document.createElement('button');
 button.textContent=name;
 button.onclick=()=>{
 dialog.close();
 if(id==='focus')update('focus',!studio.focus);
 else if(id==='ai-instruction'){update('focus',false);const panel=target.closest('details');if(panel)panel.open=true;target.focus()}
 else target.click();
 };
 list.append(button);
 }
 if(!list.children.length)list.textContent='No matching commands.';
 }
 const launch=document.createElement('button');
 launch.textContent='Ctrl K';launch.ariaLabel='Incantations';
 launch.onclick=()=>{input.value='';filter();dialog.showModal();input.focus()};
 toolbar.append(launch);
 input.oninput=filter;
 dialog.addEventListener('keydown',event=>{
 event.stopPropagation();
 if(event.target===input&&event.key==='Enter')list.firstElementChild?.click();
 if(event.key==='ArrowDown')(event.target.nextElementSibling?.matches('button')?event.target.nextElementSibling:list.firstElementChild)?.focus();
 if(event.key==='ArrowUp')(event.target.previousElementSibling||input).focus();
 });
 window.addEventListener('keydown',event=>{
 if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'&&!dialog.open){
 event.preventDefault();event.stopImmediatePropagation();launch.click();
 }
 },{capture:true,signal});
 signal.addEventListener('abort',()=>dialog.close(),{once:true});
}
