'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {createServer}=require('../server.js');
const {issuanceStore}=require('../issuance.cjs');
const randomKey=()=>crypto.randomBytes(32).toString('hex');
const origin='https://seats.example.org';
async function setup(t,legacy=false){
  const password=crypto.randomUUID();
  const dir=mkdtempSync(join(tmpdir(),'seat-issuance-'));
  const database=join(dir,'center.sqlite');
  const issuanceKey=randomKey();
  let server,base;
  const stop=()=>new Promise(r=>server.close(r));
  async function start(useKey=true){
    if(server?.listening)await stop();
    server=createServer({database,password,origin,issuanceKey:useKey?issuanceKey:undefined});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    base='http://127.0.0.1:'+server.address().port;
  }
  function client(admin){
    let cookie='';
    return async(action,body={},status=200)=>{
      const result=await fetch(base+'/api',{method:'POST',headers:{
        Origin:origin,'Content-Type':'application/json','X-MR':'1',Cookie:cookie
      },body:JSON.stringify({action,admin,...body})});
      assert.equal(result.status,status,action);
      assert.equal(result.headers.get('cache-control'),'no-store');
      if(result.headers.has('set-cookie'))cookie=result.headers.get('set-cookie').split(';')[0];
      const data=await result.json();
      assert.ok(!JSON.stringify(data).includes(issuanceKey));
      assert.ok(!JSON.stringify(data).includes('issuedBox'));
      return data;
    };
  }
  await start(!legacy);
  t.after(async()=>{if(server.listening)await stop();rmSync(dir,{recursive:true,force:true});});
  const admin=client(true),student=client(false);
  const login=()=>admin('login',{password});
  const create=(name='가상 학생')=>admin('create-account',{name,gender:'male',limit:null});
  await login();
  return {password,admin,client,student,create,restart:async()=>{await start();await login();}};
}
test('관리자 발급표만 현재 비밀번호를 표시하고 재시작·이름 변경·재발급·삭제를 반영한다',async t=>{
  const {admin,client,create,student,restart}=await setup(t);
  const {issued,accounts:[a]}=await create();
  await create('다른 학생');
  const list=async()=> (await admin('issued-codes')).rows;
  assert.equal((await list()).length,2);
  assert.equal((await list())[1].pin,issued.pin);
  assert.equal(JSON.stringify(await admin('view')).includes('"pin"'),false);
  await client(true)('issued-codes',{},401);
  await student('login',{username:issued.username,password:issued.pin});
  await student('issued-codes',{},403);
  await student('issued-codes',{admin:true},401);
  assert.equal((await student('view')).issuedView,undefined);
  await restart();
  assert.equal((await list())[1].pin,issued.pin);
  await admin('edit-account',{id:a.id,version:a.version,name:'새 이름',gender:'male',limit:null});
  assert.equal((await list())[1].pin,issued.pin);
  const changed=await admin('reset-pin',{id:a.id,version:a.version+1});
  assert.equal((await list())[1].pin,changed.issued.pin);
  assert.notEqual(changed.issued.pin,issued.pin);
  assert.equal(changed.issued.username,issued.username);
  await admin('delete-account',{id:a.id,version:a.version+2});
  assert.ok(!(await list()).some(r=>r.id===a.id));
  await admin('logout');
  await admin('issued-codes',{},401);
});
test('이전 계정은 로그인과 발급 정보 열람만으로 변경되지 않는다',async t=>{
  const {admin,create,student,restart}=await setup(t,true);
  const {issued,accounts:[a]}=await create();
  await admin('issued-codes',{},503);
  await restart();
  await student('login',{username:issued.username,password:issued.pin});
  assert.deepEqual((await admin('issued-codes')).rows,[{id:a.id,version:a.version,status:'legacy'}]);
  assert.equal((await admin('view')).accounts[0].version,a.version);
  const fresh=await admin('reset-pin',{id:a.id,version:a.version});
  assert.equal((await admin('issued-codes')).rows[0].pin,fresh.issued.pin);
});
test('관리자 확인이 만료되면 재인증하고 반복 오류를 제한한다',async t=>{
  const {admin,create,password}=await setup(t);
  await create();
  const now=Date.now();
  t.mock.method(Date,'now',()=>now+125000);
  assert.deepEqual(await admin('issued-codes'),{reauth:true});
  await admin('issued-codes',{password:'invalid'},403);
  assert.equal((await admin('issued-codes',{password})).rows.length,1);
  t.mock.method(Date,'now',()=>now+250000);
  for(let i=0;i<7;i++)await admin('issued-codes',{password:'invalid'},403);
  await admin('issued-codes',{password},429);
});
test('0으로 시작하는 발급 번호를 보존하고 다른 키나 다른 계정의 데이터는 표시하지 않는다',()=>{
  const store=issuanceStore(randomKey());
  const row={id:'a',username:'AAA0000',version:1,secret:{salt:randomKey(),digest:randomKey()}};
  store.seal(row.id,row.username,row.secret,'000041');
  assert.equal(store.read(row).pin,'000041');
  assert.equal(store.read({...row,id:'b'}).status,'unavailable');
  assert.equal(issuanceStore(randomKey()).read(row).status,'unavailable');
  const box=row.secret.issuedBox;
  store.seal(row.id,row.username,row.secret,'000041');
  assert.notEqual(row.secret.issuedBox,box);
  row.secret.issuedBox='invalid';
  assert.equal(store.read(row).status,'unavailable');
});
