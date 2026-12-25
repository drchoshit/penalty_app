'use strict';
const crypto=require('node:crypto');

const phone=value=>typeof value==='string'?value.trim().replace(/[ -]/g,''):'';
function reject(status,message){
  throw Object.assign(new Error(message),{status});
}

function invitation(account,pin,url) {
  return `[메디컬로드맵]
${account.name} 학생의 희망 좌석 신청 안내입니다.

${url}
아이디  ${account.username}
비밀번호  ${pin}

로그인 후 원하는 좌석을 1~3순위로 선택해 제출해 주세요. 최종 배정 결과는 같은 계정으로 확인하실 수 있습니다.`;
}

function koreanSender(raw){
  const n=phone(raw).replace(/[()]/g,'').replace(/^\+82/,'0');
  if(/^1[568]\d{6}$/.test(n))return n;
  if(!/^0?\d{8,11}$/.test(n))return '';
  return n.startsWith('0')?n:'0'+n;
}

// The host service owns the CoolSMS credentials. Never accept them or the
// sender, message template or API origin from an HTTP request.
function createCoolSms({credentials={},request=globalThis.fetch}={}){
  const key=credentials.apiKey?.trim(),secret=credentials.apiSecret?.trim();
  const sender=koreanSender(credentials.sender);
  const enabled=!!(sender&&key&&secret);
  const sending=new Set(),traffic=[];
  const rateKey=crypto.randomBytes(32);
  let info={enabled,configured:false,senderEnd:sender.slice(-4),senderActive:null,
    message:enabled?'쿨SMS 연결을 확인하고 있습니다.':'서버의 쿨SMS 발신번호와 API 설정을 확인해 주세요.'};
  let checking,cached;
  let lastCheck=0;
  async function call(path,payload){
    const date=new Date().toISOString(),salt=crypto.randomBytes(16).toString('hex');
    const signature=crypto.createHmac('sha256',secret).update(date+salt).digest('hex');
    const headers={Authorization:`HMAC-SHA256 apiKey=${key}, date=${date}, salt=${salt}, signature=${signature}`};
    if(payload)headers['Content-Type']='application/json';
    try{
      const response=await request('https://api.solapi.com'+path,{
        method:payload?'POST':'GET',headers,redirect:'error',
        body:payload?JSON.stringify(payload):undefined,signal:AbortSignal.timeout(payload?9500:6500)
      });
      let data=null;
      try{data=await response.json();}catch{}
      return {status:response.status,data,ok:response.ok};
    }catch{
      // In particular, do not log headers, message bodies or gateway errors.
      return {status:0,ok:false,data:null};
    }
  }
  async function inspect(){
    const [cash,ids]=await Promise.all([call('/cash/v1/balance'),call('/senderid/v1/numbers/active')]);
    const balanceOk=cash.ok&&Number.isFinite(cash.data?.balance);
    const numbers=Array.isArray(ids.data)?ids.data:ids.data?.senderIds;
    const active=ids.ok&&Array.isArray(numbers)?
      numbers.some(i=>i?.status==='ACTIVE'&&koreanSender(i.phoneNumber)===sender):null;
    const auth=balanceOk||active!==null;
    const configured=auth&&active!==false;
    const message=!auth?'쿨SMS 연결을 확인하지 못했습니다. 잠시 후 다시 확인해 주세요.':
      active===false?'설정된 발신번호가 쿨SMS의 사용 가능한 번호 목록에 없습니다.':
      active===null?'계정은 연결됐지만 발신번호 조회가 제한되었습니다.':'발신번호 인증을 확인했습니다.';
    info={enabled,configured,senderEnd:sender.slice(-4),senderActive:active,message};
    lastCheck=Date.now();
    // Only report connection flags. Account details and monetary amounts stay private.
    console.info('[mediseats] CoolSMS balance='+(balanceOk?'ok':cash.status)+
      ' sender='+(active===null?'unverified-'+ids.status:active?'active':'inactive')+
      ' funds='+(balanceOk?((cash.data.balance>0||cash.data.point>0)?'positive':'empty'):'unknown'));
    cached={sms:info,balance:balanceOk?cash.data.balance:null,point:balanceOk&&Number.isFinite(cash.data.point)?cash.data.point:null};
    return cached;
  }
  function check(){
    if(!enabled)return Promise.resolve({sms:info,balance:null,point:null});
    if(checking)return checking;
    if(cached&&Date.now()-lastCheck<3000)return Promise.resolve(cached);
    checking=inspect().finally(()=>{checking=null;});
    return checking;
  }
  // Read-only verification. Startup must never send an SMS or block health checks.
  const ready=check().then(()=>undefined).catch(()=>{console.warn('[mediseats] CoolSMS status unavailable');});
  async function send(id,receiver,message){
    if(!info.configured)reject(422,info.message);
    const to=phone(receiver);
    if(!/^010\d{8}$/.test(to))reject(400,'010으로 시작하는 휴대폰 번호 11자리를 입력해 주세요.');
    if(sending.has(id))reject(409,'진행 중인 발송 요청이 있습니다.');
    const now=Date.now();
    const digest=crypto.createHmac('sha256',rateKey).update(to).digest('hex');
    while(traffic.length&&traffic[0].at<now-3600000)traffic.shift();
    if(traffic.length>=120||traffic.filter(i=>i.at>now-60000).length>=20||
       traffic.filter(i=>i.digest===digest&&i.at>now-600000).length>=5)
      reject(429,'발송 요청이 많습니다. 잠시 후 다시 시도해 주세요.');
    traffic.push({digest,at:now});
    sending.add(id);
    try{
      const result=await call('/messages/v4/send-many/detail',{
        messages:[{from:sender,to,type:'LMS',subject:'메디컬로드맵 좌석 신청',text:message}],
        allowDuplicates:false
      });
      const data=result.data,counts=data?.groupInfo?.count;
      const failures=data?.failedMessageList;
      // Never mark a transport timeout as a definite rejection or retry it automatically.
      if((result.status>=400&&result.status<500&&result.status!==408&&data?.errorCode)||
          (result.ok&&(failures?.length>0||counts?.registeredFailed>0||counts?.sentFailed>0))){
        const code=String(data?.errorCode||failures?.[0]?.statusCode||'');
        if(/balance|cash|credit|point/i.test(code))reject(422,'쿨SMS 잔액을 확인해 주세요.');
        if(/sender|from/i.test(code))reject(422,'쿨SMS 발신번호 등록 상태를 확인해 주세요.');
        reject(422,'쿨SMS에서 발송 요청을 거절했습니다. 발신번호와 잔액을 확인해 주세요.');
      }
      const accepted=result.ok&&Array.isArray(failures)&&failures.length===0&&
        counts?.registeredSuccess===1&&counts?.registeredFailed===0;
      return {status:accepted?'accepted':'unknown',last4:to.slice(-4),at:Date.now()};
    }finally{sending.delete(id);}
  }
  return {status:()=>info,ready,check,send,busy:id=>sending.has(id)};
}
module.exports={createCoolSms,invitation};
