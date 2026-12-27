import { timingSafeEqual } from "node:crypto";
import { isIPv4 } from "node:net";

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

async function submit(msg, testOnly) {
  const key = process.env.MR_SEATS_ALIGO_API_KEY;
  const user_id = process.env.MR_SEATS_ALIGO_USER_ID;
  const sender = digits(process.env.MR_SEATS_ALIGO_SENDER);
  const receiver = digits(process.env.MR_ADMISSION_RECEIVER);
  if (!key || !user_id || !sender || !/^010\d{8}$/.test(receiver)) return "unconfigured";
  const body = new URLSearchParams({key, user_id, sender, receiver, msg,
    msg_type:"SMS", testmode_yn:testOnly === false ? "N" : "Y"});
  try {
    const r = await fetch("https://apis.aligo.in/send/", {
      method:"POST",body,signal:AbortSignal.timeout(5000),redirect:"error"
    });
    if (!r.ok) return "unknown";
    const data = await r.json();
    const code = Number(data.result_code);
    if (code === 1 && Number(data.success_cnt) === 1 && Number(data.error_cnt) === 0)
      return "accepted";
    const detail = String(data.message || "");
    const ip = /ip|아이피/i.test(detail) && detail.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/)?.[0];
    console.warn("MR_ADMISSION_ALIGO code=" + (Number.isInteger(code) ? code : "invalid")
      + (ip && isIPv4(ip) ? " ip=" + ip : "") + (testOnly ? " test" : " live"));
    return code < 0 || Number(data.error_cnt) === 1 ? "rejected" : "unknown";
  } catch { return "unknown"; }
}

export async function checkAligo() {
  const status = await submit("[메디컬로드맵] 상담 알림 연동 점검", true);
  console.info("MR_ADMISSION_ALIGO_TEST status=" + status);
}

export async function admissionAlert(req, res) {
  res.set("Cache-Control","no-store");
  const secret = process.env.MR_ADMISSION_SMS_SECRET;
  const got = Buffer.from(req.get("authorization") || "");
  const expected = Buffer.from("Bearer " + secret);
  if (!secret || secret.length < 32 || got.length !== expected.length || !timingSafeEqual(got,expected))
    return res.sendStatus(403);
  const event = req.body || {};
  const msg = messageFor(event);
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
  record.status = await submit(msg,false);
  return res.json({status:record.status});
}
