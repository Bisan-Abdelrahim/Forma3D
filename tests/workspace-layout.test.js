import test from 'node:test';
import assert from 'node:assert/strict';
import {visibleProjects,projectCounts} from '../src/pages/ProjectsPage.js';
import {shell,accountTabs} from '../src/components/Shell.js';
const projects=[{id:'one',name:'Product study',shared:false,updatedAt:'2026-12-01'},
 {id:'two',name:'Shared architecture',shared:true,updatedAt:'2026-12-03'},
 {id:'three',name:'Another study',shared:false,updatedAt:'2026-12-02'}];
test('workspace filters and counts reflect actual loaded projects without mutating their order',()=>{
 assert.deepEqual(projectCounts(projects),{all:3,personal:2,shared:1});
 assert.deepEqual(projectCounts([]),{all:0,personal:0,shared:0});
 assert.deepEqual(visibleProjects(projects,{filter:'shared'}).map(p=>p.id),['two']);
 assert.deepEqual(visibleProjects(projects,{search:' STUDY ',filter:'personal'}).map(p=>p.id),['three','one']);
 assert.deepEqual(visibleProjects(projects,{sort:'oldest'}).map(p=>p.id),['one','three','two']);
 assert.deepEqual(visibleProjects(projects,{sort:'name'}).map(p=>p.id),['three','one','two']);
 assert.deepEqual(visibleProjects(projects,{search:'No match'}),[]);
 assert.deepEqual(projects.map(p=>p.id),['one','two','three']);
});
test('compact navigation preserves routes, account access and logout without fabricated counts',()=>{
 const markup=shell('Content','profile',{email:'real@example.invalid',profile:{full_name:'<script>alert(1)</script>'}});
 assert.ok(markup.includes('href="/dashboard"'));assert.ok(markup.includes('href="/projects?filter=shared"'));
 assert.ok(markup.includes('href="/editor/demo"'));assert.ok(markup.includes('href="/profile"'));
 assert.ok(markup.includes('data-logout'));assert.ok(markup.includes('data-project-count="all" hidden'));
 assert.ok(!markup.includes('<script>'));assert.ok(markup.includes('aria-current="page"'));
 const tabs=accountTabs('security');assert.ok(tabs.includes('href="/settings?tab=security" data-route aria-current="page"'));
 assert.ok(tabs.includes('href="/settings"'));assert.ok(tabs.includes('Edit profile'));assert.ok(tabs.includes('aria-label="Account sections"'));
});
