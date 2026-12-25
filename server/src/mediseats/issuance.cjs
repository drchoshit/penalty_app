'use strict';

const crypto=require('node:crypto');

// The only input to seal() is a new app-generated code at issuance time.
// Login verification stays independent of this optional administrator view.
function issuanceStore(value){
  const key=typeof value==='string'&&/^[a-f0-9]{64}$/i.test(value)?Buffer.from(value,'hex'):null;
  const context=(id,username,secret)=>Buffer.from(JSON.stringify([
    'mediseats:issued:v1',id,username,secret.salt,secret.digest
  ]));
  function seal(id,username,secret,pin){
    if(!key)return;
    const iv=crypto.randomBytes(12);
    const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(context(id,username,secret));
    const data=Buffer.concat([cipher.update(pin,'ascii'),cipher.final()]);
    // Contained inside secret so no account view, event or student response includes it.
    secret.issuedBox=Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64url');
  }
  function read(account){
    const {id,username,version,secret}=account;
    const row={id,version};
    if(!username)return {...row,status:'unissued'};
    if(!secret?.issuedBox)return {...row,status:'legacy'};
    try{
      const box=Buffer.from(secret.issuedBox,'base64url');
      if(!key||box.length!==34)throw Error();
      const decipher=crypto.createDecipheriv('aes-256-gcm',key,box.subarray(0,12));
      decipher.setAAD(context(id,username,secret));
      decipher.setAuthTag(box.subarray(12,28));
      const pin=Buffer.concat([decipher.update(box.subarray(28)),decipher.final()]).toString('ascii');
      if(/^\d{6}$/.test(pin))return {...row,status:'issued',pin};
    }catch{}
    return {...row,status:'unavailable'};
  }
  return {enabled:!!key,seal,read};
}
module.exports={issuanceStore};
