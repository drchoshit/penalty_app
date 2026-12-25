'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
// Use the same SQLite package installed by the host service.
let DatabaseSync;
try { DatabaseSync = require('better-sqlite3'); }
catch(e) { if(e.code!=='MODULE_NOT_FOUND')throw e; DatabaseSync=require('node:sqlite').DatabaseSync; }
const derive=require('node:util').promisify(crypto.scrypt);
const Seats = require('./public/core.js');
const {createCoolSms,invitation}=require('./coolsms.cjs');
const {issuanceStore}=require('./issuance.cjs');
const key=()=>crypto.randomBytes(24).toString('base64url');
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const hash=value=>crypto.createHash('sha256').update(value).digest();
function pinSecret(pin,salt=key()){
  const digest=crypto.scryptSync(pin,salt,32).toString('hex');
  return {salt,digest};
}
async function checkLogin(pin,secret){
  const digest=await derive(pin,secret.salt,32);
  return crypto.timingSafeEqual(digest,Buffer.from(secret.digest,'hex'));
}
function matches(pin,secret){
  const actual=pinSecret(pin,secret.salt);
  return crypto.timingSafeEqual(Buffer.from(actual.digest,'hex'),Buffer.from(secret.digest,'hex'));
}
const types={html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',webp:'image/webp',svg:'image/svg+xml'};
const assets=['index.html','core.js','app.js','style.css','room.webp','desk.webp','icon.svg'];
function createServer({database,password,origin='',renderOrigin='',smsCredentials,smsRequest,issuanceKey}) {
  const origins=new Set([origin,renderOrigin].filter(Boolean));
  const issuance=issuanceStore(issuanceKey);
  if(issuanceKey!==undefined)console.info('[mediseats] Issuance protection '+(issuance.enabled?'ready':'unavailable'));
  const db=new DatabaseSync(database);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000; CREATE TABLE IF NOT EXISTS center(id INTEGER PRIMARY KEY CHECK(id=1), content TEXT NOT NULL)');
  db.prepare('INSERT OR IGNORE INTO center VALUES (1,?)').run(JSON.stringify(Seats.init(key)));
  const read=db.prepare('SELECT content FROM center WHERE id=1');
  const write=db.prepare('UPDATE center SET content=? WHERE id=1');
  const sms=createCoolSms({credentials:smsCredentials,request:smsRequest});
  let state=JSON.parse(read.get().content);
  if(!state.accounts){state=Seats.migrate(state,key);write.run(JSON.stringify(state));}
  const dummy=pinSecret(key());
  let inFlight=0;
  const sessions=new Map(), attempts=new Map(), feeds=new Set();
  const interval=setInterval(()=>{
    for(const [k,session] of sessions) {
      if(session.expires<=Date.now())sessions.delete(k);
      else if(session.invite?.expires<=Date.now())delete session.invite;
    }
    for(const [k,item] of attempts) if(item.until<=Date.now())attempts.delete(k);
    for(const res of feeds)res.write(': keepalive\n\n');
  },20000);
  interval.unref();
  const sessionId=(req,role)=>new RegExp('(?:^|;\\s*)mr_seats_'+role+'=([\\w-]+)').exec(req.headers.cookie||'')?.[1];
  const sessionFor=(req,role)=>{
    const session=sessions.get(sessionId(req,role));
    return session?.role===role&&session.expires>Date.now()?session:null;
  };
  const cookie=(role,id,age,root)=>'mr_seats_'+role+'='+id+'; HttpOnly; Path='+root+'; SameSite=Strict; Max-Age='+age+(origin.startsWith('https:')?'; Secure':'');
  const server=http.createServer(async(req,res)=>{
    const root=req.mrSeatBase||'/';
    res.removeHeader('X-Powered-By');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:");
    const send=(code,data)=>{
      res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});
      res.end(JSON.stringify(data));
    };
    try {
      const url=req.url.split('?')[0];
      if(req.method==='GET'||req.method==='HEAD') {
        if(url==='/healthz'||url==='/api/health')return send(200,{ok:true});
        if(url==='/events' && req.method==='GET'){
          if(!sessionFor(req,'admin')&&!sessionFor(req,'student'))return send(401,{error:'로그인이 필요합니다.'});
          if(feeds.size>=500) return send(503,{error:'요청이 많습니다.'});
          res.writeHead(200,{'Content-Type':'text/event-stream','X-Accel-Buffering':'no','Cache-Control':'no-cache, no-transform'});
          res.write('retry: 4000\ndata: '+state.rev+'\n\n');
          feeds.add(res);
          res.once('close',()=>feeds.delete(res));
          return;
        }
        const asset=['/','/admin'].includes(url)?'index.html':url.slice(1);
        if(!assets.includes(asset))return send(404,{error:'페이지를 찾을 수 없습니다.'});
        const file=fs.readFileSync(path.join(__dirname,'public',asset));
        res.writeHead(200,{'Content-Type':types[asset.split('.').pop()]});
        return res.end(file);
      }
      if(req.method!=='POST'||url!=='/api')return send(404,{error:'요청 경로를 확인해 주세요.'});
      if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'') ||
        req.headers['x-mr']!=='1' || (req.headers.origin && (origins.size?!origins.has(req.headers.origin):req.headers.origin!=='http://'+req.headers.host))) fail(403,'접속 주소를 확인해 주세요.');
      const chunks=[];
      let length=0;
      for await(const chunk of req){length+=chunk.length;if(length>16384)fail(413,'입력값이 너무 깁니다.');chunks.push(chunk);}
      let b;
      try{b=JSON.parse(Buffer.concat(chunks).toString());}catch{fail(400,'요청을 확인해 주세요.');}
      if(!b||typeof b.action!=='string')fail(400,'잘못된 요청입니다.');
      const role=b.admin===true?'admin':'student';
      const sid=sessionId(req,role);
      const listing=b.action==='issued-codes';
      const prior=listing?sessionFor(req,role):null;
      if(listing){
        if(!prior)fail(401,'다시 로그인해 주세요.');
        if(prior.role!=='admin')fail(403,'관리자만 발급 정보를 확인할 수 있습니다.');
        if(!issuance.enabled)fail(503,'발급 정보 보호 설정을 확인해 주세요.');
        if(Date.now()-prior.verifiedAt>=120000&&b.password===undefined)
          return send(200,{reauth:true});
      }
      // Step-up uses the same password check and failure limits as an admin login.
      if(b.action==='login'||(listing&&b.password!==undefined)){
        const username=typeof b.username==='string'?b.username.trim().toUpperCase():'';
        const isStudent=role==='student';
        const invalid='아이디 또는 비밀번호를 확인해 주세요.';
        if(isStudent&&!/^[A-Z]{3}[0-9]{4}$/.test(username))fail(401,invalid);
        // 프록시가 있는 운영 환경에서도 계정 단위로 실패 횟수를 제한한다.
        const buckets=isStudent?['student:'+username,'address:'+(req.ip||req.socket.remoteAddress)]:['admin'];
        const now=Date.now();
        for(const k of buckets){
          const bucket=attempts.get(k);
          if(bucket&&bucket.until>now&&bucket.n>=(k.startsWith('address:')?80:7))
            fail(429,'로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.');
        }
        const a=isStudent&&state.accounts.find(a=>a.username===username&&a.active);
        let ok=false;
        if(typeof b.password==='string'&&isStudent&&/^[0-9]{6}$/.test(b.password)){
          // Bound memory use and avoid blocking other requests while checking a PIN.
          if(inFlight>=4)fail(429,'로그인 요청이 많습니다. 잠시 후 다시 시도해 주세요.');
          inFlight++;
          try{
            const valid=await checkLogin(b.password,a?.secret||dummy);
            const current=state.accounts.find(x=>x.id===a?.id);
            ok=valid&&!!a&&current?.active&&current.secret.digest===a.secret.digest;
          }finally{inFlight--;}
        }else if(!isStudent&&typeof b.password==='string'){
          ok=crypto.timingSafeEqual(hash(b.password),hash(password));
        }
        if(!ok){
          for(const k of buckets){
            const bucket=attempts.get(k);
            if(!bucket||bucket.until<=now)attempts.set(k,{n:1,until:now+(k.startsWith('student:')?300000:60000)});
            else bucket.n++;
          }
          fail(listing?403:401,isStudent?invalid:'관리자 비밀번호를 확인해 주세요.');
        }
        attempts.delete(buckets[0]);
        if(listing){
          prior.verifiedAt=now;
        }else{
          sessions.delete(sid);
          const id=key(),age=isStudent?3600:28800;
          sessions.set(id,{role,expires:now+age*1000,verifiedAt:now,accountId:a?.id});
          res.setHeader('Set-Cookie',cookie(role,id,age,root));
          return send(200,{ok:true});
        }
      }
      if(listing){
        if(!Number.isFinite(prior.verifiedAt)||Date.now()-prior.verifiedAt>=120000)
          return send(200,{reauth:true});
        return send(200,{rows:state.accounts.map(issuance.read)});
      }
      if(b.action==='logout'){
        sessions.delete(sid);
        res.setHeader('Set-Cookie',cookie(role,'',0,root));
        return send(200,{ok:true});
      }
      const session=sessionFor(req,role);
      if(!session)fail(401,'다시 로그인해 주세요.');
      if(role==='admin'&&b.action==='view')await sms.ready;
      const auth={admin:role==='admin',accountId:session.accountId};
      const site=root==='/'?origin:(renderOrigin+root.slice(0,-1));
      const notify=()=>{for(const client of feeds)client.write('data: '+state.rev+'\n\n');};
      if(['sms-check','send-invite'].includes(b.action)){
        if(!auth.admin)fail(403,'관리자만 문자를 발송할 수 있습니다.');
        if(b.action==='sms-check')return send(200,await sms.check());
        const invite=session.invite;
        const account=invite&&state.accounts.find(a=>a.id===invite.id);
        if(!invite||invite.token!==b.token||invite.expires<=Date.now()||
           !account?.active||account.version!==invite.version||account.sms||
           typeof b.pin!=='string'||!/^\d{6}$/.test(b.pin)||
           !crypto.timingSafeEqual(invite.digest,hash(b.pin)))
          fail(409,'발송할 수 없는 안내문입니다. 계정과 최근 발송 상태를 확인해 주세요.');
        // Only a server-generated message for this session's current issuance may be sent.
        const receipt=await sms.send(account.id,b.receiver,invitation(account,b.pin,invite.url),b.senderChoice);
        if(session.invite===invite)delete session.invite;
        // Never hold SQLite locks over a network request or overwrite concurrent seat edits.
        const next=JSON.parse(read.get().content);
        const target=next.accounts.find(a=>a.id===account.id);
        if(target?.version===invite.version){
          target.sms=receipt;
          next.rev++;
          write.run(JSON.stringify(next));
          state=next;
          notify();
        }
        return send(200,{receipt});
      }
      let issued;
      if(b.action!=='view'){
        if(['edit-account','reset-pin','set-active','delete-account'].includes(b.action)&&sms.busy(b.id))
          fail(409,'문자 발송 중입니다. 잠시 후 변경해 주세요.');
        db.exec('BEGIN IMMEDIATE');
        try{
          const current=JSON.parse(read.get().content);
          const next=Seats.apply(current,auth,b,key,a=>{
            do {
              issued=Seats.credentials(current,crypto.randomInt,a.username);
            } while(a.secret&&matches(issued.pin,a.secret));
            const secret=pinSecret(issued.pin);
            issuance.seal(a.id,issued.username,secret,issued.pin);
            return {username:issued.username,secret};
          });
          write.run(JSON.stringify(next));
          db.exec('COMMIT');
          state=next;
        }catch(err){db.exec('ROLLBACK');throw err;}
        if(issued){
          attempts.delete('student:'+issued.username);
          const a=state.accounts.find(x=>x.username===issued.username);
          const url=(site||'http://localhost:3000')+'/';
          issued.message=invitation(a,issued.pin,url);
          issued.token=key();
          session.invite={id:a.id,version:a.version,token:issued.token,digest:hash(issued.pin),
            expires:Date.now()+15*60000,url};
        }
        if(['reset-pin','delete-account','set-active'].includes(b.action)){
          for(const [id,item] of sessions)if(item.accountId===b.id)sessions.delete(id);
        }
        notify();
      }
      send(200,{...Seats.view(state,auth),issued,origin:site,issuedView:auth.admin?issuance.enabled:undefined,sms:auth.admin?sms.status():undefined});
    }catch(err){
      if(!err.status)console.error(err);
      if(!res.headersSent)send(err.status||500,{error:err.status?err.message:'저장하지 못했습니다. 잠시 후 다시 시도해 주세요.'});
      else res.end();
    }
  });
  server.stopFeeds=()=>{for(const res of feeds)res.end();};
  server.on('close',()=>{clearInterval(interval);db.close();});
  return server;
}
module.exports={createServer};
