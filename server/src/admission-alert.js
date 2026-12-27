import { timingSafeEqual } from "node:crypto";
import { createHmac, randomBytes } from "node:crypto";
import cool from "./mediseats/coolsms.cjs";

const seen = new Map();
const digits = v => (v || "").replace(/\D/g, "");
function messageFor({ mode, day, time }) {
  if (typeof day !== "string" || !/^\d{4}-\d\d-\d\d$/.test(day) || typeof time !== "string") return;
  const date = day.slice(5).replace("-", "/");
  if (mode === "visit" && ["14:30","19:30","22:30"].includes(time))
    return "[메디컬로드맵] 방문 상담 예약 " + date + " " + time;
  if (mode === "call" && /^(?:1\d|2[0-2]):[0-5]\d–(?:(?:1\d|2[0-2]):[0-5]\d|23:00)$/.test(time)
      && time.slice(0,5) < time.slice(6))
    return "[메디컬로드맵] 전화 상담 요청 " + date + " " + time.replace("–", "~");
}


// Keep the academy sender, manager-only test destination, and applicant separate.
const receiver = digits(process.env.MR_ADMISSION_RECEIVER);
const testReceiver = digits(process.env.MR_ADMISSION_TEST_RECEIVER);
const mobile = value => typeof value==="string" && /^010\d{8}$/.test(value);
const bucketKey = randomBytes(32);
const credentials = {
  apiKey:process.env.COOLSMS_API_KEY?.trim(),
  apiSecret:process.env.COOLSMS_API_SECRET?.trim(),
  sender:receiver
};
const sms = cool.createCoolSms({credentials});
const testMessage = "[메디컬로드맵] 입학 상담 문자 알림 테스트입니다.";

function confirmationFor(event) {
  if (!messageFor(event)) return;
  const date=event.day.replaceAll("-","/")+" "+event.time.replace("–","~");
  return "[메디컬로드맵] "+date+(event.mode==="visit"
    ? " 방문 상담이 예약됐습니다." : " 전화 상담 신청이 접수됐습니다.");
}

// Report only messages that this instance actually submitted as a manager test.
const testTemplates=new Map([[testMessage,"generic"]]);

function authorization() {
  const date=new Date().toISOString(), salt=randomBytes(16).toString("hex");
  const signature=createHmac("sha256",credentials.apiSecret).update(date+salt).digest("hex");
  return "HMAC-SHA256 apiKey="+credentials.apiKey+", date="+date+", salt="+salt+", signature="+signature;
}

// Only run when an authenticated manager explicitly checks the connection.
// Restrict the lookup to this destination and the exact test template.
// Suppress raw responses, identifiers and contact details.
async function checkRecentTest() {
  if(!mobile(testReceiver))return;
  try {
    const query = new URLSearchParams({
      to:testReceiver, type:"SMS", limit:"20",
      startDate:new Date(Date.now()-86400000).toISOString(),
      endDate:new Date().toISOString()
    });
    const r = await fetch("https://api.solapi.com/messages/v4/list?"+query,{
      headers:{Authorization:authorization()}, redirect:"error", signal:AbortSignal.timeout(3800)
    });
    if(!r.ok)return;
    const data=await r.json();
    const rows=Object.values(data?.messageList||{}).filter(m=>testTemplates.has(m?.text) &&
      digits(m.to)===testReceiver && digits(m.from)===receiver);
    for (const [text,kind] of testTemplates) {
      const matches=rows.filter(m=>m.text===text).sort((a,b)=>Date.parse(b.dateCreated)-Date.parse(a.dateCreated));
      const row=matches[0];
      if(!row)continue;
      const code=/^\d{4}$/.test(String(row.statusCode))?row.statusCode:"pending";
      console.info("MR_ADMISSION_TEST_REPORT to="+testReceiver.slice(-4)+" from="+receiver.slice(-4)+
        " kind="+kind+" code="+code+" received="+!!row.dateReceived+" count="+matches.length);
    }
  }catch{/* A missing report never changes the sending configuration. */}
}

export async function checkCoolSms() {
  const {sms:status,balance,point} = await sms.check();
  const ready = status.senderActive === true && (balance > 0 || point > 0)
    && /^010\d{8}$/.test(receiver) && !!credentials.apiKey && !!credentials.apiSecret;
  console.info("MR_ADMISSION_COOL ready="+ready+" sender="+!!status.senderActive+
    " fixed="+/^010\d{8}$/.test(receiver)+" line="+receiver.slice(-4)+" testEnd="+testReceiver.slice(-4)+" funds="+(balance>0||point>0));
  return ready;
}

async function submit(to,msg) {
  try {
    if (!/^010\d{8}$/.test(receiver) || !credentials.apiKey || !credentials.apiSecret || !mobile(to) || Buffer.byteLength(msg)>90)
      return "unconfigured";
    const auth=authorization();
    const r=await fetch("https://api.solapi.com/messages/v4/send-many/detail",{
      method:"POST",headers:{Authorization:auth,"Content-Type":"application/json"},
      body:JSON.stringify({messages:[{from:receiver,to,type:"SMS",text:msg}],allowDuplicates:false}),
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
      return res.json({ready,testEnd:mobile(testReceiver)?testReceiver.slice(-4):null});
    }
    catch { return res.json({ready:false}); }
  }
  const testing = event.test === true;
  const sample=testing && event.preview!==undefined;
  const msg = testing ? (sample ? (event.preview && confirmationFor(event.preview)) : testMessage) : messageFor(event);
  if (!msg || typeof event.id !== "string" || !/^[a-f0-9-]{36}$/.test(event.id))
    return res.sendStatus(400);
  const now = Date.now();
  for (const [id, record] of seen) if (now-record.at > 86400000) seen.delete(id);
  const key=(testing?"test:":"booking:")+event.id;
  const old=seen.get(key);
  if (old) return res.json({status:old.status,applicant:old.applicant});
  const recent=[...seen.values()].filter(r=>now-r.at<3600000);
  if (recent.length >= 100)
    return res.json({status:"limited",applicant:"limited"});
  const record={at:now,status:"unknown",applicant:"unknown"};
  seen.set(key,record);
  if (testing) {
    // No copy to the academy and no receiver from the request in test mode.
    if(sample){
      if (testTemplates.size>=20) testTemplates.delete([...testTemplates.keys()][1]);
      testTemplates.set(msg,event.preview.mode);
    }
    record.status=await submit(testReceiver,msg);
  } else {
    const to=event.phone;
    const confirmation=confirmationFor(event);
    if (to===receiver) {
      record.status=record.applicant=await submit(receiver,confirmation);
    } else {
      let applicant="unconfigured";
      if (mobile(to)) {
        const token=createHmac("sha256",bucketKey).update(to).digest("hex");
        record.token=token;
        applicant=recent.filter(r=>r.token===token).length>=5?"limited":submit(to,confirmation);
      }
      [record.status,record.applicant]=await Promise.all([submit(receiver,msg),applicant]);
    }
  }
  console.info("MR_ADMISSION_DELIVERY status="+record.status+" test="+testing+
    (testing?"":" confirmation="+record.applicant));
  return res.json({status:record.status,applicant:record.applicant});
}

