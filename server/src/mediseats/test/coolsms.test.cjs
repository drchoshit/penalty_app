'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHmac,randomUUID}=require('node:crypto');
const {mkdtempSync,readFileSync,rmSync}=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {createServer}=require('../server.js');
const accepted={failedMessageList:[],groupInfo:{count:{registeredSuccess:1,registeredFailed:0,sentFailed:0}}};
const config={apiKey:randomUUID(),apiSecret:randomUUID(),sender:'02-0000-0000'};
const receiver='010-0000-0000';
const origin='https://seats.example.org';
async function fixture(t,{smsCredentials=config,active=true,auth=true,activeRows,records=[]}={}){
  const dir=mkdtempSync(join(tmpdir(),'seat-coolsms-'));
  const database=join(dir,'seats.sqlite');
  const password=randomUUID();
  const calls=[];
  let server,base,answer=()=>accepted;
  const smsRequest=async (url,options)=>{
    const fields=options.body?JSON.parse(options.body):null;
    calls.push({url,fields,options});
    if(!auth)return Response.json({errorCode:'InvalidApiKey',errorMessage:config.apiSecret},{status:401});
    if(url.endsWith('/cash/v1/balance'))return Response.json({balance:1200,point:10});
    if(url.endsWith('/senderid/v1/numbers/active'))return Response.json(activeRows??(active?[{phoneNumber:'0200000000',status:'ACTIVE'}]:[]));
    if(url.endsWith('/senderid/v1/numbers'))return Response.json({senderIds:records});
    return Response.json(await answer());
  };
  async function start(){
    server=createServer({database,password,origin,smsCredentials,smsRequest});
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
      assert.equal(JSON.stringify(data).includes(config.apiSecret),false);
      return data;
    };
  }
  const admin=client();
  await admin('login',{password});
  const issue=()=>admin('create-account',{name:'학생',gender:'male',limit:null});
  return {admin,client,issue,calls,
    respond:cb=>{answer=cb;},restart:async()=>{
      await stop();
      assert.equal(readFileSync(database).includes(config.apiKey),false);
      assert.equal(readFileSync(database).includes('01000000000'),false);
      await start();await admin('login',{password});
    }};
}
test('관리자만 쿨SMS 잔액과 발신번호 상태를 확인하고 시작 시에는 조회만 한다',async t=>{
  const {admin,client,issue,calls}=await fixture(t);
  await client()('sms-check',{},401);
  const {issued}=await issue();
  const student=client(false);
  await student('login',{username:issued.username,password:issued.pin});
  assert.equal((await student('view')).sms,undefined);
  for(const action of ['sms-check','send-invite'])await student(action,{},403);
  const res=await admin('sms-check');
  assert.equal(res.balance,1200);
  assert.equal(res.sms.senderActive,true);
  assert.equal(res.sms.senderEnd,'0000');
  // A manual check can refresh the cache on slower hosts.
  const lookup=['https://api.solapi.com/cash/v1/balance','https://api.solapi.com/senderid/v1/numbers/active'];
  assert.ok(calls.length===2||calls.length===4);
  for(let i=0;i<calls.length;i+=2)assert.deepEqual(calls.slice(i,i+2).map(c=>c.url),lookup);
  for(const {options} of calls){
    assert.equal(options.method,'GET');
    assert.equal(options.body,undefined);
    assert.equal(options.redirect,'error');
    const parts=Object.fromEntries(options.headers.Authorization.replace('HMAC-SHA256 ','').split(', ').map(v=>v.split('=')));
    assert.equal(parts.apiKey,config.apiKey);
    assert.equal(parts.signature,createHmac('sha256',config.apiSecret).update(parts.date+parts.salt).digest('hex'));
  }
  assert.notEqual(calls[0].options.headers.Authorization,calls[1].options.headers.Authorization);
});
test('쿨SMS 설정 누락, 인증 오류 또는 미등록 번호일 때 문자 요청을 차단하고 좌석 기능은 유지한다',async t=>{
  for(const options of [{active:false},{smsCredentials:{}},{auth:false}]){
    const {admin,issue,calls}=await fixture(t,options);
    const {issued,sms}=await issue();
    assert.equal(sms.configured,false);
    await admin('send-invite',{...issued,receiver},422);
    assert.ok(calls.every(c=>c.options.method==='GET'));
    assert.equal((await admin('view')).seats.length,67);
  }
});
test('신규 발급과 재발급 안내문은 한 번호에 한 번만 접수되며 원문은 저장하지 않는다',async t=>{
  const {admin,issue,calls,restart}=await fixture(t);
  const {issued,accounts:[a]}=await issue();
  const send=(extra,code)=>admin('send-invite',{...issued,receiver,...extra},code);
  for(const bad of ['010123','01011112222,01033334444','01000000000\n01011111111','123-456-7890',null])await send({receiver:bad},400);
  await send({token:randomUUID()},409);
  await send({pin:'aaaaaa'},409);
  assert.equal(calls.length,2);
  const {receipt}=await send({message:'OTHER',msg:'other',url:'https://example.com',sender:'11111111'});
  assert.equal(receipt.status,'accepted');
  assert.equal(calls[2].url,'https://api.solapi.com/messages/v4/send-many/detail');
  assert.equal(calls[2].options.method,'POST');
  assert.equal(calls[2].fields.messages.length,1);
  const f=calls[2].fields.messages[0];
  assert.equal(f.from,'0200000000');
  assert.equal(f.to,'01000000000');
  assert.equal(f.type,'LMS');
  assert.equal(f.text,issued.message);
  for(const value of [origin+'/',issued.username,issued.pin])assert.ok(f.text.includes(value));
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
  assert.equal(calls.filter(c=>c.options.method==='POST').length,2);
});
test('전송 중 중복 클릭과 비밀번호 변경 차단, 다른 좌석 수정은 보존',async t=>{
  const {admin,issue,calls,respond}=await fixture(t);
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
  assert.equal(calls.length,3);
  assert.equal((await admin('view')).seats[5],'open');
});
test('명시적으로 거절된 요청만 재시도 가능, 시간 초과 시 접수 미확인',async t=>{
  const {admin,issue,calls,respond}=await fixture(t);
  const {issued}=await issue();
  const body={...issued,receiver};
  respond(()=>({failedMessageList:[{statusMessage:config.apiKey}],groupInfo:{count:{registeredFailed:1,registeredSuccess:0}}}));
  await admin('send-invite',body,422);
  respond(()=>{throw Error('timeout');});
  assert.equal((await admin('send-invite',body)).receipt.status,'unknown');
  await admin('send-invite',body,409);
  assert.equal(calls.filter(c=>c.options.method==='POST').length,2);
});

test('쿨SMS 응답이 불완전하면 성공으로 표시하거나 중복 발송하지 않는다',async t=>{
  const {admin,issue,respond,calls}=await fixture(t);
  const {issued}=await issue();
  respond(()=>({groupInfo:{}}));
  const body={...issued,receiver};
  assert.equal((await admin('send-invite',body)).receipt.status,'unknown');
  await admin('send-invite',body,409);
  assert.equal(calls.filter(c=>c.options.method==='POST').length,1);
});

test('활성 목록의 문자열, 국가번호, 전체 목록의 인증 상태를 대조한다',async t=>{
  for(const options of [{activeRows:['02-0000-0000']},{activeRows:['+82 2 0000 0000']},
    {activeRows:[],records:[{phoneNumber:'0200000000',status:'ACTIVE'}]}]){
    const {admin}=await fixture(t,options);
    const {sms}=await admin('sms-check');
    assert.equal(sms.senderActive,true);
    assert.deepEqual(sms.alternatives,[]);
  }
});
test('기본 번호가 없을 때 관리자에게 확인된 대체 번호만 제공하고 직접 선택한 경우만 접수한다',async t=>{
  const {admin,issue,calls}=await fixture(t,{activeRows:['01000001111'],
    records:[{phoneNumber:'0200000000',status:'EXPIRED'},{phoneNumber:'01000001111',status:'ACTIVE'}]});
  const {issued,sms}=await issue();
  assert.equal(sms.senderActive,false);
  assert.equal(sms.alternatives.length,1);
  assert.equal(sms.alternatives[0].mask,'010-****-1111');
  assert.equal(JSON.stringify(sms).includes('01000001111'),false);
  await admin('send-invite',{...issued,receiver},422);
  await admin('send-invite',{...issued,receiver,senderChoice:'01000001111'},422);
  assert.ok(calls.every(c=>c.options.method==='GET'));
  await admin('send-invite',{...issued,receiver,senderChoice:sms.alternatives[0].id});
  assert.equal(calls.at(-1).fields.messages[0].from,'01000001111');
});
