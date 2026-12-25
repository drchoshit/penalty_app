'use strict';
const path=require('node:path');
const fs=require('node:fs');
const domain='www.mediseats.kr';
const base='/mediseats';
let service;

// Run before the host application's middleware. Do not share its JSON parser,
// CORS rules, cookie names, database, or client-side catch-all route.
module.exports=function seats(req,res,next){
  const host=(req.headers.host||'').toLowerCase().split(':')[0];
  const url=req.url.split('?')[0];
  const own=host===domain||host==='mediseats.kr';
  const prefixed=url===base||url.startsWith(base+'/');
  if(!own&&!prefixed)return next();
  if(host==='mediseats.kr'||(own&&prefixed)){
    res.writeHead(308,{Location:'https://'+domain+(prefixed?req.url.slice(base.length)||'/':req.url)});
    return res.end();
  }
  if(!own&&url===base){
    res.writeHead(308,{Location:base+'/'});
    return res.end();
  }
  try{
    if(!service){
      const password=process.env.MR_SEATS_ADMIN_PASSWORD;
      if(!password||password.trim().length<9)throw new Error('missing configuration');
      const dir=process.env.MR_SEATS_DIR||'/var/data/mediseats';
      fs.mkdirSync(dir,{recursive:true,mode:0o700});
      service=require('./server.js').createServer({
        database:path.join(dir,'mr.sqlite'),password,
        issuanceKey:process.env.MR_SEATS_ISSUANCE_KEY,
        smsCredentials:{
          apiKey:process.env.COOLSMS_API_KEY,
          apiSecret:process.env.COOLSMS_API_SECRET,
          sender:process.env.COOLSMS_SENDER_PHONE||process.env.COOLSMS_SENDER
        },
        origin:'https://'+domain,
        renderOrigin:(process.env.RENDER_EXTERNAL_URL||'https://penalty-app.onrender.com').replace(/\/+$/,'')
      });
    }
    req.mrSeatBase=own?'/':base+'/';
    if(!own)req.url=req.url.slice(base.length);
    service.emit('request',req,res);
  }catch(e){
    console.error('Mediseats initialization failed',e.code||e.name);
    res.writeHead(503,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});
    res.end('좌석 서비스 설정을 확인해 주세요.');
  }
};
