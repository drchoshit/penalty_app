'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes,randomUUID}=require('node:crypto');
const {mkdtempSync,readFileSync,rmSync}=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {createServer}=require('../server.js');
const accepted={result_code:1,success_cnt:1,error_cnt:0};
const config={userId:'example-only',apiKey:randomUUID(),sender:'02-0000-0000'};
const receiver='010-0000-0000';
const origin='https://seats.example.org';
async function fixture(t,smsInitial,refusal='인증 오류'){
  const dir=mkdtempSync(join(tmpdir(),'seat-aligo-'));
  const database=join(dir,'seats.sqlite');
  const password=randomUUID(),smsKey=randomBytes(32).toString('hex');
  const calls=[];
  let server,base,answer=()=>accepted;
  const smsRequest=async (url,options)=>{
    assert.equal(options.method,'POST');
    assert.equal(options.redirect,'error');
    const fields=Object.fromEntries(options.body);
    calls.push({url,fields});
    if(url.endsWith('/remain/'))return Response.json(fields.key===config.apiKey?
      {result_code:'1',LMS_CNT:'24'}:{result_code:-101,message:refusal+' '+fields.key});
    assert.equal(url,'https://apis.aligo.in/send/');
    return Response.json(await answer());
  };
  async function start(){
    server=createServer({database,password,origin,smsKey,smsRequest,smsInitial});
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    base='http://127.0.0.1:'+server.address().port;
  }
  const stop=()=>new Promise(r=>server.close(r));
  await start();
  t.after(async()=>{if(server.listening)await stop();rmSync(dir,{recursive:true,force:true});});
  function client(admin=true){
    let cookie='';
    return async(action,params={},code=200)=>{
      const response=await fetch(base+'/api',{method:'POST',headers:{
        Origin:origin,'Content-Type':'application/json','X-MR':'1',Cookie:cookie},
        body:JSON.stringify({action,admin,...params})});
      assert.equal(response.status,code,action);
      const data=await response.json();
      if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
      assert.equal(JSON.stringify(data).includes(config.apiKey),false);
      return data;
    };
  }
  const admin=client();
  await admin('login',{password});
  const issue=()=>admin('create-account',{name:'학생',gender:'male',limit:null});
  return {admin,client,issue,calls,configure:()=>admin('aligo-configure',config),
    respond:cb=>{answer=cb;},restart:async()=>{
      await stop();
      assert.equal(readFileSync(database).includes(config.apiKey),false);
      assert.equal(readFileSync(database).includes('01000000000'),false);
      await start();await admin('login',{password});
    }};
}
test('알리고 설정은 관리자 전용이며 저장할 때 잔여량만 확인하고 키를 암호화한다',async t=>{
  const {admin,client,issue,configure,calls,restart}=await fixture(t);
  await client()('aligo-check',{},401);
  const {issued}=await issue();
  const student=client(false);
  await student('login',{username:issued.username,password:issued.pin});
  assert.equal((await student('view')).aligo,undefined);
  for(const action of ['aligo-configure','aligo-check','send-invite'])await student(action,config,403);
  await admin('send-invite',{...issued,receiver},409);
  await admin('aligo-configure',{...config,sender:'1,2'},400);
  assert.equal(calls.length,0);
  const saved=await configure();
  assert.equal(saved.remaining,24);
  assert.equal(saved.aligo.configured,true);
  assert.equal(calls[0].url,'https://apis.aligo.in/remain/');
  assert.deepEqual(Object.keys(calls[0].fields).sort(),['key','user_id']);
  const rejected=await admin('aligo-configure',{...config,apiKey:'invalid123'},400);
  assert.ok(!rejected.error.includes('invalid123'));
  await restart();
  assert.equal((await admin('aligo-check')).remaining,24);
  assert.ok(calls.every(c=>c.url.endsWith('/remain/')));
});
test('신규 발급과 재발급 안내문은 한 번호에 한 번만 접수되며 원문은 저장하지 않는다',async t=>{
  const {admin,issue,configure,calls,restart}=await fixture(t);
  await configure();
  const {issued,accounts:[a]}=await issue();
  const send=(extra,code)=>admin('send-invite',{...issued,receiver,...extra},code);
  for(const bad of ['010123','01011112222,01033334444','01000000000\n01011111111','123-456-7890',null])await send({receiver:bad},400);
  await send({token:randomUUID()},409);
  await send({pin:'aaaaaa'},409);
  assert.equal(calls.length,1);
  const {receipt}=await send({message:'OTHER',msg:'other',url:'https://example.com',sender:'11111111'});
  assert.equal(receipt.status,'accepted');
  const f=calls[1].fields;
  assert.equal(f.sender,'0200000000');
  assert.equal(f.receiver,'01000000000');
  assert.equal(f.msg_type,'LMS');
  assert.equal(f.msg,issued.message);
  for(const value of [origin+'/',issued.username,issued.pin])assert.ok(f.msg.includes(value));
  assert.equal(f.testmode_yn,undefined);
  await send({},409);
  await restart();
  const view=await admin('view');
  assert.equal(view.issued,undefined);
  assert.equal(view.accounts[0].sms.last4,'0000');
  assert.equal(view.accounts[0].sms.status,'accepted');
  const next=await admin('reset-pin',{id:a.id,version:a.version});
  assert.equal(next.accounts[0].sms,undefined);
  await send({},409);
  await admin('send-invite',{...next.issued,receiver});
  assert.equal(calls.length,3);
});
test('전송 중 중복 클릭과 비밀번호 변경 차단, 다른 좌석 수정은 보존',async t=>{
  const {admin,issue,configure,calls,respond}=await fixture(t);
  await configure();
  const {issued,accounts:[a],seats,seatsRev}=await issue();
  let release,started;
  const ready=new Promise(resolve=>started=resolve);
  respond(()=>new Promise(resolve=>{release=resolve;started();}));
  const body={...issued,receiver};
  const first=admin('send-invite',body);
  await ready;
  try{
    await admin('send-invite',body,409);
    await admin('reset-pin',{id:a.id,version:a.version},409);
    seats[5]='open';
    await admin('seats',{seats,seatsRev});
  }finally{release(accepted);}
  await first;
  assert.equal(calls.length,2);
  assert.equal((await admin('view')).seats[5],'open');
});
test('명시적으로 거절된 요청만 재시도 가능, 시간 초과 시 접수 미확인',async t=>{
  const {admin,issue,configure,calls,respond}=await fixture(t);
  await configure();
  const {issued}=await issue();
  const body={...issued,receiver};
  respond(()=>({result_code:-101,message:config.apiKey}));
  await admin('send-invite',body,422);
  respond(()=>{throw Error('timeout');});
  assert.equal((await admin('send-invite',body)).receipt.status,'unknown');
  await admin('send-invite',body,409);
  assert.equal(calls.length,3);
});
test('서버의 초기 설정은 잔여량 조회 성공 시에만 저장하고 이후 관리자의 변경을 보존한다',async t=>{
  const {admin,calls,restart}=await fixture(t,config);
  const initial=await admin('view');
  assert.equal(initial.aligo.configured,true);
  assert.equal(initial.aligo.senderEnd,'0000');
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,'https://apis.aligo.in/remain/');
  assert.equal(calls[0].fields.user_id,config.userId);
  assert.deepEqual(Object.keys(calls[0].fields).sort(),['key','user_id']);
  await admin('aligo-configure',{...config,sender:'02-0000-0011'});
  await restart();
  const current=await admin('view');
  assert.equal(current.aligo.senderEnd,'0011');
  assert.equal(calls.length,2);
  assert.ok(calls.every(c=>c.url.endsWith('/remain/')));
});
test('알리고 초기 인증 실패 시 좌석 서비스는 유지하고 서버 설정을 재확인할 수 있다',async t=>{
  const bad={...config,apiKey:randomUUID()};
  const {admin,calls,issue}=await fixture(t,bad);
  const initial=await admin('view');
  assert.equal(initial.aligo.configured,false);
  assert.equal(initial.aligo.canImport,true);
  assert.ok(!JSON.stringify(initial).includes(bad.apiKey));
  await issue();
  await admin('aligo-check',{},400);
  assert.equal(calls.length,2);
  assert.ok(calls.every(c=>c.url.endsWith('/remain/')));
  await admin('aligo-configure',config);
  assert.equal((await admin('view')).aligo.configured,true);
});
test('발송 서버 인증 거부 시 IP만 표시하고 알리고 응답과 키는 숨긴다',async t=>{
  const bad={...config,apiKey:randomUUID()};
  const {admin,calls}=await fixture(t,bad,'미인증 서버 IP [192.0.2.16] <private>');
  const result=await admin('view');
  assert.equal(result.aligo.configured,false);
  assert.ok(result.aligo.initialError.includes('192.0.2.16'));
  assert.ok(!result.aligo.initialError.includes('private'));
  assert.ok(!result.aligo.initialError.includes(bad.apiKey));
  assert.equal(calls.length,1);
  assert.ok(calls[0].url.endsWith('/remain/'));
});
