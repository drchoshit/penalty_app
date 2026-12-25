'use strict';
const crypto = require('node:crypto');
const {isIPv4}=require('node:net');

function reject(status,message) {
  throw Object.assign(new Error(message),{status});
}
const phone = value => typeof value === 'string' ? value.trim().replace(/[ -]/g,'') : '';
const count = n => /^\d+$/.test(String(n)) && Number.isSafeInteger(Number(n)) ? Number(n) : -1;

function invitation(account,pin,url) {
  return `[메디컬로드맵]
${account.name} 학생의 희망 좌석 신청 안내입니다.

${url}
아이디  ${account.username}
비밀번호  ${pin}

로그인 후 원하는 좌석을 1~3순위로 선택해 제출해 주세요. 최종 배정 결과는 같은 계정으로 확인하실 수 있습니다.`;
}

// Never put provider keys or message bodies in the shared center JSON, events or logs.
function createAligo({db,secret,request=globalThis.fetch,initial}) {
  const key = /^[0-9a-f]{64}$/i.test(secret||'') ? Buffer.from(secret,'hex') : null;
  const aad = Buffer.from('mediseats:aligo:v1');
  db.exec('CREATE TABLE IF NOT EXISTS aligo_settings(id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL)');
  const stored = db.prepare('SELECT payload FROM aligo_settings WHERE id=1').get();
  let config, checking = false;
  const sending = new Set();
  const checks=[], traffic=[];
  if (key && stored) {
    try {
      const [iv,tag,data]=stored.payload.split('.').map(part=>Buffer.from(part,'base64url'));
      const cipher=crypto.createDecipheriv('aes-256-gcm',key,iv);
      cipher.setAAD(aad);
      cipher.setAuthTag(tag);
      config=JSON.parse(Buffer.concat([cipher.update(data),cipher.final()]).toString());
    } catch { console.error('Cannot read the saved Aligo configuration.'); }
  }
  function save(next) {
    const iv=crypto.randomBytes(12);
    const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(aad);
    const data=Buffer.concat([cipher.update(JSON.stringify(next)),cipher.final()]);
    const payload=[iv,cipher.getAuthTag(),data].map(v=>v.toString('base64url')).join('.');
    db.prepare('INSERT OR REPLACE INTO aligo_settings VALUES (1,?)').run(payload);
    config=next;
  }
  // Import an initial account once. An encrypted account subsequently saved by the
  // administrator takes precedence on restarts. Never overwrite an unreadable row.
  const seed=(!stored&&initial?.apiKey&&initial.userId&&initial.sender)?initial:null;
  let initialError='';
  function status() {
    return {enabled:!!key,configured:!!config,senderEnd:config?.sender.slice(-4),
      canImport:!!seed&&!config,initialError:config?'':initialError};
  }
  async function call(account,route,fields={}) {
    try {
      const response=await request('https://apis.aligo.in/'+route+'/',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(9000),
        body:new URLSearchParams({key:account.apiKey,user_id:account.userId,...fields})
      });
      if (response.ok) return await response.json();
    } catch { /* Provider errors can contain credentials or phone numbers. */ }
    return null;
  }
  function reason(data) {
    const code=String(data?.result_code);
    const msg=String(data?.message||'');
    if(/IP|아이피/i.test(msg)){
      // Surface only an IPv4 address explicitly reported by Aligo. A whole
      // provider message may contain credentials, sender details or HTML.
      const ip=msg.match(/(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?!\d|\.\d)/g)?.find(isIPv4);
      const hint=ip?'알리고가 확인한 이번 요청의 IP는 '+ip+'입니다. ':'';
      return hint+'알리고 문자API의 신청/인증에서 발송 서버 IP 등록 상태를 확인해 주세요.';
    }
    if(/발신|발송번호/.test(msg))return '알리고에 등록된 발신번호를 확인해 주세요.';
    if(/잔액|잔여|충전|포인트/.test(msg))return '알리고 문자 잔액을 확인해 주세요.';
    if(code==='-101'||/인증|키|회원|로그인/.test(msg))return '알리고 아이디, API 키, 허용 IP를 확인해 주세요.';
    return '알리고에서 요청을 거절했습니다.'+(/^-\d{1,6}$/.test(code)?' (코드 '+code+')':'');
  }
  async function configure(values) {
    if (!key) reject(503,'문자 설정을 저장할 수 없습니다. 서버의 암호화 키를 확인해 주세요.');
    if (checking||sending.size) reject(409,'진행 중인 요청이 끝나면 다시 시도해 주세요.');
    const input=values.action==='aligo-check'?(config||seed):values;
    const next={
      userId:typeof input?.userId==='string'?input.userId.trim():'',
      apiKey:typeof input?.apiKey==='string'?input.apiKey.trim():'',
      sender:phone(input?.sender)
    };
    if (!next||!/^\S{1,100}$/.test(next.userId)||!/^\S{1,256}$/.test(next.apiKey)||!/^\d{8,12}$/.test(next.sender))
      reject(400,'알리고 아이디, API 키, 등록된 발신번호를 입력해 주세요.');
    const now=Date.now();
    while(checks.length && checks[0]<now-60000)checks.shift();
    if(checks.length>=6)reject(429,'연결 확인은 잠시 후 다시 시도해 주세요.');
    checks.push(now);
    checking=true;
    try {
      const result=await call(next,'remain');
      if(!result)reject(502,'알리고 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      if(String(result.result_code)!=='1'){
        const code=String(result.result_code);
        const error=Object.assign(new Error(reason(result)),{status:400,
          providerCode:/^-\d{1,6}$/.test(code)?code:'invalid'});
        throw error;
      }
      const remaining=count(result.LMS_CNT);
      if(remaining<0)reject(502,'장문 발송 가능 건수를 확인하지 못했습니다.');
      if(values.action==='aligo-configure'||!config)save(next);
      return {aligo:status(),remaining};
    } finally { checking=false; }
  }
  async function send(id,receiver,message) {
    if(!config)reject(409,'알리고 설정을 먼저 완료해 주세요.');
    const to=phone(receiver);
    if(!/^010\d{8}$/.test(to))reject(400,'010으로 시작하는 휴대폰 번호 11자리를 입력해 주세요.');
    if(sending.has(id)||checking)reject(409,'진행 중인 요청이 있습니다.');
    const now=Date.now();
    const digest=crypto.createHmac('sha256',key).update(to).digest('hex');
    while(traffic.length && traffic[0].at<now-3600000)traffic.shift();
    if(traffic.length>=120||traffic.filter(i=>i.at>now-60000).length>=20||
       traffic.filter(i=>i.digest===digest&&i.at>now-600000).length>=5)
      reject(429,'발송 요청이 많습니다. 잠시 후 다시 시도해 주세요.');
    traffic.push({digest,at:now});
    sending.add(id);
    try {
      // One recipient per issue. No automatic retries even after a timeout.
      const data=await call(config,'send',{sender:config.sender,receiver:to,msg:message,msg_type:'LMS'});
      const ok=String(data?.result_code)==='1'&&count(data?.success_cnt)===1&&count(data?.error_cnt)===0;
      if(!ok && (/^-\d+$/.test(String(data?.result_code)) ||
        (count(data?.success_cnt)===0&&count(data?.error_cnt)>0)))reject(422,reason(data));
      return {status:ok?'accepted':'unknown',last4:to.slice(-4),at:Date.now()};
    } finally { sending.delete(id); }
  }
  async function initialize(){
    if(!seed){
      if(config)console.info('[mediseats] Aligo encrypted settings loaded');
      return;
    }
    try{
      const {remaining}=await configure({action:'aligo-check'});
      console.info('[mediseats] Aligo verified and saved. LMS available='+String(remaining>0));
    }catch(err){
      // Only local, sanitized messages may be logged. Do not log raw API responses.
      initialError=err.status?err.message:'알리고 연결 정보를 저장하지 못했습니다.';
      console.warn('[mediseats] Aligo setup failed ('+(err.providerCode||err.status||'storage')+') '+initialError);
    }
  }
  return {status,configure,send,busy:id=>sending.has(id),ready:initialize()};
}
module.exports={createAligo,invitation};
