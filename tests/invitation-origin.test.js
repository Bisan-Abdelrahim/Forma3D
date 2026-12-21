import test from 'node:test';
import assert from 'node:assert/strict';
import {CollaborationService,invitationError} from '../src/services/CollaborationService.js';

test('local invitation connection failures identify the allowed origin only on alternate local addresses',()=>{
  assert.match(invitationError({},'http://127.0.0.1:5194'),/localhost:5173/);
  for(const origin of ['https://forma.example','http://localhost:5173']){
    assert.doesNotMatch(invitationError({},origin),/localhost/);
  }
});

test('username handles and email searches preserve the intended recipient',async()=>{
  const queries=[];
  const client={functions:{invoke:async(_, {body})=>{
    queries.push(body.query);return {data:{users:[]}};
  }}};
  const service=new CollaborationService({client,auth:{requireUser:async()=>({})}});
  await service.search('project',' @artist ');
  await service.search('project',' artist@example.org ');
  assert.deepEqual(queries,['artist','artist@example.org']);
});
