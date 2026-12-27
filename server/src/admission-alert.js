import { timingSafeEqual } from "node:crypto";
import { createHmac, randomBytes } from "node:crypto";
import cool from "./mediseats/coolsms.cjs";

const seen = new Map();
const digits = v => (v || "").replace(/\D/g, "");
function messageFor({ mode, day, time }) {
  if (typeof day !== "string" || !/^\d{4}-\d\d-\d\d$/.test(day) || typeof time !== "string") return;
  const date = day.slice(5).replace("-", "/");
  if (mode === "visit" && ["11:00","14:00","17:00"].includes(time))
    return "[메디컬로드맵] 방문 상담 예약 " + date + " " + time;
  if (mode === "call" && /^(1\d:[0-5]\d)–(1\d:[0-5]\d|20:00)$/.test(time)
      && time.slice(0,5) < time.slice(6))
    return "[메디컬로드맵] 전화 상담 요청 " + date + " " + time.replace("–", "~");
}


// Admission alerts always go from the academy line to the same line.
// The default sender for the other services must not be used as a fallback.
const receiver = digits(process.env.MR_ADMISSION_RECEIVER);
const credentials = {
  apiKey:process.env.COOLSMS_API_KEY?.trim(),
  apiSecret:process.env.COOLSMS_API_SECRET?.trim(),
  sender:receiver
};
const sms = cool.createCoolSms({credentials});
const testMessage = "[메디컬로드맵] 입학 상담 문자 알림 테스트입니다.";

function authorization() {
  const date=new Date().toISOString(), salt=randomBytes(16).toString("hex");
  const signature=createHmac("sha256",credentials.apiSecret).update(date+salt).digest("hex");
  return "HMAC-SHA256 apiKey="+credentials.apiKey+", date="+date+", salt="+salt+", signature="+signature;
}

// Only run when an authenticated manager explicitly checks the connection.
// Restrict the lookup to this destination and the exact test template.
// Suppress raw responses, identifiers and contact details.
async function checkRecentTest() {
  try {
    const query = new URLSearchParams({
      to:receiver, type:"SMS", limit:"20",
      startDate:new Date(Date.now()-86400000).toISOString(),
      endDate:new Date().toISOString()
    });
    const r = await fetch("https://api.solapi.com/messages/v4/list?"+query,{
      headers:{Authorization:authorization()}, redirect:"error", signal:AbortSignal.timeout(3800)
    });
    if(!r.ok)return;
    const data=await r.json();
    const row=Object.values(data?.messageList||{}).filter(m=>m?.text===testMessage && digits(m.to)===receiver)
      .sort((a,b)=>Date.parse(b.dateCreated)-Date.parse(a.dateCreated))[0];
    if(!row)return;
    const code=/^\d{4}$/.test(String(row.statusCode))?row.statusCode:"pending";
    const same=digits(row.from)===receiver;
    const last4=digits(row.from).slice(-4);
    console.info("MR_ADMISSION_TEST_REPORT to="+receiver.slice(-4)+" from="+last4+
      " same="+same+" code="+code+" received="+!!row.dateReceived);
  }catch{/* A missing report never changes the sending configuration. */}
}

export async function checkCoolSms() {
  const {sms:status,balance,point} = await sms.check();
  const ready = status.senderActive === true && (balance > 0 || point > 0)
    && /^010\d{8}$/.test(receiver) && !!credentials.apiKey && !!credentials.apiSecret;
  console.info("MR_ADMISSION_COOL ready="+ready+" sender="+!!status.senderActive+
    " fixed="+/^010\d{8}$/.test(receiver)+" line="+receiver.slice(-4)+" funds="+(balance>0||point>0));
  return ready;
}

async function submit(msg) {
  try {
    if (!/^010\d{8}$/.test(receiver) || !credentials.apiKey || !credentials.apiSecret || !receiver)
      return "unconfigured";
    const auth=authorization();
    const r=await fetch("https://api.solapi.com/messages/v4/send-many/detail",{
      method:"POST",headers:{Authorization:auth,"Content-Type":"application/json"},
      body:JSON.stringify({messages:[{from:receiver,to:receiver,type:"SMS",text:msg}],allowDuplicates:false}),
      signal:AbortSignal.timeout(5400),redirect:"error"
    });
    const data=await r.json(), count=data?.groupInfo?.count, failures=data?.failedMessageList;
    if (r.ok && Array.isArray(failures) && !failures.length && count?.registeredSuccess===1
        && count.registeredFailed===0 && !count.sentFailed) return "accepted";
    if ((r.status>=400 && r.status<500 && r.status!==408 && data?.errorCode) ||
        (r.ok && (failures?.length || count?.registeredFailed || count?.sentFailed))) return "rejected";
  } catch {}
  return "unknown";
}

export async function admissionAlert(req, res) {
  res.set("Cache-Control","no-store");
  const secret = process.env.MR_ADMISSION_SMS_SECRET;
  const got = Buffer.from(req.get("authorization") || "");
  const expected = Buffer.from("Bearer " + secret);
  if (!secret || secret.length < 32 || got.length !== expected.length || !timingSafeEqual(got,expected))
    return res.sendStatus(403);
  const event = req.body || {};
  if (event.check === true) {
    try {
      const [ready] = await Promise.all([checkCoolSms(),checkRecentTest()]);
      return res.json({ready});
    }
    catch { return res.json({ready:false}); }
  }
  const msg = event.test === true ? testMessage : messageFor(event);
  if (!msg || typeof event.id !== "string" || !/^[a-f0-9-]{36}$/.test(event.id))
    return res.sendStatus(400);
  const now = Date.now();
  for (const [id, record] of seen) if (now-record.at > 86400000) seen.delete(id);
  const old = seen.get(event.id);
  if (old) return res.json({status:old.status});
  if ([...seen.values()].filter(r=>now-r.at<3600000).length >= 100)
    return res.json({status:"limited"});
  const record = {at:now, status:"unknown"};
  seen.set(event.id,record);
  record.status = await submit(msg);
  console.info("MR_ADMISSION_DELIVERY status="+record.status+" test="+(event.test===true));
  return res.json({status:record.status});
}
