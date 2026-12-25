'use strict';
const mount=location.pathname.startsWith('/mediseats/')?'/mediseats':'';
const $=sel=>document.querySelector(sel);
const pictures={room:'room.webp',desk:'desk.webp'};
const icons={
  eye:'<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  hide:'<path d="M3 3l18 18M10 5.3Q16 4 22 12q-1.1 2-3.1 3.7M6.3 6.3Q3.8 8.2 2 12q4 7 10 7 2.7 0 4.6-1.2M10 10a3 3 0 0 0 4 4"/>',
  plus:'<path d="M5 12h14M12 5v14"/>',
  sms:'<path d="M4 18a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10l-5 3v-3zM7 9h10M7 13h6"/>',
  help:'<circle cx="12" cy="12" r="9"/><path d="M9.4 9a2.7 2.7 0 1 1 4.1 2.3c-1.2.7-1.5 1-1.5 2.2M12 17h.01"/>',
  lock:'<rect x="4.5" y="10" width="15" height="11" rx="3"/><path d="M7.5 10V7a4.5 4.5 0 0 1 9 0v3M12 14.5v2"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.1"/>',
  seat:'<path d="M5.5 11V6A3 3 0 0 1 8.5 3h7a3 3 0 0 1 3 3v5M5 19v2m14-2v2"/><path d="M6.5 14v-1.5a2.25 2.25 0 0 0-4.5 0v3A3.5 3.5 0 0 0 5.5 19h13a3.5 3.5 0 0 0 3.5-3.5v-3a2.25 2.25 0 0 0-4.5 0V14z"/>',
  door:'<path d="M3 21h18M5 21V3h14v18M5 3l9 3v15m-3-8v1"/>',
  image:'<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9" r="1.5"/><path d="m21 15-4.5-4.5-9 9m5-5L18 20"/>',
  check:'<path d="m4.5 12 5 5L20 6.5"/>',
  done:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  up:'<path d="m6 15 6-6 6 6"/>',down:'<path d="m6 9 6 6 6-6"/>',
  x:'<path d="M6 6l12 12M6 18 18 6"/>',
  user:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  logout:'<path d="M10 4H4v16h6M8 12h13m-5-5 5 5-5 5"/>',
  grid:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  link:'<path d="M10 14l4-4m-5 1 5-5a4.25 4.25 0 1 1 6 6l-4 4M15 13l-5 5a4.25 4.25 0 1 1-6-6l4-4"/>',
  copy:'<rect x="8" y="8" width="13" height="13" rx="3"/><path d="M15 5V3H3v12h2"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  reset:'<path d="M3 4v6h6M4 9a8.5 8.5 0 1 1 .4 7"/>',
  close:'<path d="M6 6l12 12M6 18 18 6"/>'
};
const ic=name=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">'+icons[name]+'</svg>';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const join=a=>a.join('');
const modal=$('#modal'), main=$('#main');
const click=(action,value='')=>'data-act="'+action+'" data-value="'+esc(value)+'"';
const iconBtn=(action,ico,title,value='',disabled=false)=>`<button type="button" class="icon" ${click(action,value)} title="${title}" aria-label="${title}" ${disabled?'disabled':''}>${ic(ico)}</button>`;
const btn=(action,label,cls='secondary',value='',disabled=false)=>`<button type="button" class="${cls}" ${click(action,value)} ${disabled?'disabled':''}>${label}</button>`;
const tabs=(items,active,action,cls='seg')=>`<div class="${cls}">${join(items.map(([value,label])=>btn(action,label,value===active?'on':'',value)))}</div>`;
let state=null, mode='login', page='map', tool='open', draft=null, picks=[], editing=false, reqFilter='pending';
let connected=true, timer, pending=false, feed, generation=0, refreshQueued=false, frozenRequest=null, staleDraft=false;
let expectedVersion=0, editingAccount=null, accountAction=null, query='', adminLogin=false;
function toast(t){
  clearTimeout(timer);
  $('#toast').textContent=t;
  timer=setTimeout(()=>$('#toast').textContent='',3600);
}
function error(t){
  if(modal.open)$('#modalError').textContent=t;
  else if($('#loginError'))$('#loginError').textContent=t;
  else toast(t);
}
function show(title,body,actions='',cls=''){
  clearTimeout(codesTimer);
  modal.className=cls;
  modal.innerHTML=`<div class="spread"><h2 id="modalTitle">${title}</h2>${iconBtn('close','close','닫기')}</div><div class="modal-content">${body}</div><p role="alert" class="error" id="modalError"></p>${actions?`<div class="actions">${actions}</div>`:''}`;
  if(!modal.open)modal.showModal();
}
function confirmIt(title,body,act,label,cls='primary'){
  show(title,body,btn('close','취소')+btn(act,label,cls));
}
function photo(i){
  const text=i===0?'학습실 전경':'개인 책상과 책장';
  show(text,`<figure><img src="${i===0?pictures.room:pictures.desk}" alt="${text}"></figure>`+tabs([['0','학습실 전경'],['1','책상과 책장']],String(i),'photo'),'','gallery');
}
function help(){
  show('이용 안내',mode==='admin'?`
    <p><b>좌석 관리</b><br>상태를 고르고 좌석을 누른 뒤 저장하세요. 공개한 빈자리만 학생에게 표시됩니다.</p>
    <p><b>학생 계정</b><br>학생 이름과 성별, 공개 범위를 설정하면 아이디와 비밀번호가 발급됩니다. 발급 화면에서 학부모 번호와 안내문을 확인한 뒤 쿨SMS로 로그인 정보를 보낼 수 있습니다. 학생 계정 탭의 아이디 · 비밀번호 보기에서 발급 정보를 확인할 수 있습니다.</p>
    <p><b>배정</b><br>신청 내역에서 1순위를 확정하거나 다른 자리를 지정하세요. 확정 좌석은 다른 학생의 선택 목록에서 빠집니다.</p>`:`
    <p><b>1. 학생 계정으로 로그인</b><br>센터에서 문자로 받은 아이디와 숫자 6자리 비밀번호를 입력하세요. 비밀번호를 잊었다면 센터에 문의해 주세요.</p>
    <p><b>2. 희망 순위 선택</b><br>여학생은 1~3열, 남학생은 6~9열을 선택할 수 있습니다. 4~5열은 공통으로 이용하는 혼용석입니다. 갈색 띠는 책장, 좌석 옆 짧은 선은 의자입니다. 보라색 테두리 좌석을 순서대로 최대 3개 선택하세요. 다시 누르면 선택이 취소됩니다.</p>
    <p><b>3. 신청 및 확인</b><br>순위를 확인하고 제출해 주세요. 확정 전에는 수정할 수 있습니다. 같은 계정으로 다시 로그인하면 결과를 확인할 수 있습니다.</p>`,btn('close','확인','primary'));
}
function nav(){
  const action=mode==='login'?(adminLogin?btn('student-login',ic('user')+'학생 로그인',''):btn('admin',ic('lock')+'관리자','')):btn('exit',ic('logout')+'로그아웃','');
  $('#nav').innerHTML=btn('help',ic('help')+'<span>이용 안내</span>','').replace('<button ','<button aria-label="이용 안내" ')+action;
}
function live(){
  return `<span id="live" class="live ${connected?'':'offline'}">${connected?'실시간':'연결 확인 중'}</span>`;
}
function setOnline(ok){connected=ok;if($('#live'))$('#live').outerHTML=live();}
async function api(action,values={}){
  const admin=mode==='admin'||(mode==='login'&&adminLogin);
  const b={action,...values};
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),15000);
  let res;
  try{
    res=await fetch(mount+'/api',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-MR':'1'},body:JSON.stringify({admin,...b}),signal:controller.signal});
  }finally{clearTimeout(timeout);}
  if(!res.headers.get('content-type')?.includes('application/json'))throw Object.assign(Error('로그인 서버에 연결할 수 없습니다. 접속 주소를 확인해 주세요.'),{status:503});
  const data=await res.json();
  if(!res.ok)throw Object.assign(Error(data.error),{status:res.status});
  return data;
}
function login(isAdmin=false,message=''){
  generation++;feed?.close();modal.close();modal.innerHTML='';state=null;mode='login';adminLogin=isAdmin;nav();
  page='map';query='';draft=null;editingAccount=null;accountAction=null;reqFilter='pending';picks=[];
  history.replaceState(null,'',mount+(isAdmin?'/admin':'/'));
  document.body.classList.add('signing-in');
  const heading=isAdmin?'관리자 로그인':'학생 로그인';
  document.title=heading+' · 메디컬로드맵';
  main.innerHTML=`<section class="login-card">
    <div class="login-cover"><img src="${pictures.room}" alt="메디컬로드맵 학습실"><div><span>메디컬로드맵</span><h2>희망 좌석 신청</h2></div></div>
    <form id="login" method="post" autocomplete="on">
      <h1>${heading}</h1>
      <p>${isAdmin?'센터 관리자 비밀번호를 입력해 주세요.':'문자로 받은 아이디와 비밀번호를 입력해 주세요.'}</p>
      ${isAdmin?'':`<label class="field">아이디<div class="input-wrap">${ic('user')}<input id="loginId" type="text" name="username" autocomplete="username" autocapitalize="characters" spellcheck="false" maxlength="7" placeholder="영문 3자 + 숫자 4자리" required></div></label>`}
      <label class="field" for="password">비밀번호</label>
      <div class="input-wrap">${ic('lock')}<input id="password" type="password" autocomplete="current-password" name="password" required ${isAdmin?'placeholder="관리자 비밀번호"':'inputmode="numeric" maxlength="6" placeholder="숫자 6자리"'}>${iconBtn('reveal','eye','비밀번호 보기')}</div>
      <div role="alert" id="loginError" class="error">${esc(message)}</div>
      <button type="button" data-act="sign-in" class="primary wide" id="loginSubmit">로그인</button>
      ${'<div class="notice">'+ic('info')+(isAdmin?'센터 관리 담당자만 이용할 수 있습니다.':'로그인 정보를 잊으셨다면 센터에 문의해 주세요.')+'</div>'}
    </form>
  </section>`;
}
async function enter(next){
  generation++;feed?.close();modal.close();mode=next;state=null;draft=null;staleDraft=false;editing=false;picks=[];expectedVersion=0;
  document.body.classList.remove('signing-in');
  document.title=(next==='admin'?'좌석 관리':'희망 좌석 선택')+' · 메디컬로드맵';
  nav();main.innerHTML='<p class="loading">좌석표를 불러오고 있습니다.</p>';
  await refresh(true);
  if(state&&typeof EventSource!=='undefined'){
    feed=new EventSource(mount+'/events');
    feed.onmessage=e=>{if(Number(e.data)>state?.rev||!connected)refresh();};
    feed.onerror=()=>setOnline(false);
    feed.onopen=()=>refresh();
  }
}
function handleError(e){
  if(e.status===401&&mode!=='login'){login(mode==='admin',state?e.message:'로그인 상태를 유지할 수 없습니다. 브라우저에서 쿠키를 허용하고 다시 시도해 주세요.');return;}
  if(!e.status)setOnline(false);
  if(!state&&mode!=='login'){
    main.innerHTML='<div class="card welcome"><p>서버와 연결하지 못했습니다.</p>'+btn('retry','다시 연결')+'</div>';return;
  }
  error(e.status?e.message:'서버 연결을 확인한 뒤 다시 시도해 주세요.');
}
async function refresh(force=false){
  if(!['admin','parent'].includes(mode))return;
  if(pending&&!force){refreshQueued=true;return;}
  const id=generation;
  try{
    const data=await api('view');
    if(id!==generation||pending&&!force)return;
    setOnline(true);
    if(!state||data.rev>state.rev||data.student?.id!==state.student?.id)update(data);
  }catch(e){if(id===generation)handleError(e);}
}
async function save(action,values,after=()=>{}){
  if(pending)return;
  pending=true;
  try{
    const data=await api(action,values);
    pending=false;modal.close();setOnline(true);
    const {issued,...cleanData}=data;
    update(cleanData,action);after(issued);
  }catch(e){
    pending=false;
    if(e.status===409){modal.close();await refresh(true);}
    handleError(e);
  }finally{
    pending=false;
    if(refreshQueued){refreshQueued=false;refresh();}
  }
}
function update(data,action){
  const old=state;
  const changed=old&&(old.layoutRev!==data.layoutRev||!Seats.same(old.seats,data.seats));
  state=data;
  if(mode==='admin'){
    if(modal.open&&modal.className==='codes-dialog'&&old&&(
        old.accounts.length!==data.accounts.length||
        data.accounts.some((a,i)=>a.id!==old.accounts[i]?.id||a.version!==old.accounts[i]?.version))){
      hideCodes();toast('학생 계정이 변경되어 발급 정보 창을 닫았습니다.');
    }
    if(action==='seats'){draft=null;staleDraft=false;}
    if(draft&&old&&old.seatsRev!==data.seatsRev){staleDraft=true;toast('좌석이 변경되었습니다. 새 좌석표를 불러와 주세요.');}
    renderAdmin();return;
  }
  if(old&&old.student.id!==data.student.id){login(false,'다른 계정으로 전환되었습니다. 다시 로그인해 주세요.');return;}
  if(old&&!action&&!changed&&Seats.same(old.mine,data.mine)&&Seats.same(old.student,data.student))return;
  if(!old||action==='submit'||data.mine?.assigned||old?.mine?.version!==data.mine?.version){
    editing=false;picks=[];expectedVersion=data.mine?.version||0;
    if(modal.open&&$('#confirmPicks'))modal.close();
  }else{
    const kept=old.layoutRev===data.layoutRev?picks.filter(n=>data.seats[n-1]==='open'):[];
    if(kept.length!==picks.length){
      if(modal.open&&$('#confirmPicks'))modal.close();
      toast('좌석 상태가 바뀌어 선택이 해제되었습니다. 순위를 확인해 주세요.');
    }
    picks=kept;
  }
  renderParent();
}
const sw=(kind,label)=>`<span><i class="sw ${kind}"></i>${label}</span>`;
function seatMap(admin=false) {
  const states=admin&&draft?draft:state.seats;
  const columns=state.columns, mine=state.mine;
  const readOnly=mine&&!editing;
  const marked=readOnly?(mine.assigned?[mine.assigned]:mine.choices):picks;
  const cols=[];
  let index=0;
  for(let c=0;c<columns.length;c++){
    let list='';
    for(let i=0;i<columns[c];i++){
      const n=++index;
      const num=String(n).padStart(2,'0');
      const status=states[n-1], open=status==='open', rank=marked.indexOf(n)+1;
      const locked=admin&&state.requests.find(q=>q.assigned===n);
      const selected=!admin&&rank&&(open||mine?.assigned===n);
      const changed=admin&&state.seats[n-1]!==status;
      const label=n+'번 '+Seats.zone(n)+' 구역 '+(admin?(locked?locked.name+' 확정':Seats.stateNames[status]):selected?(mine?.assigned?'확정':rank+'순위'):(open?'선택 가능':'선택 불가'));
      list+=`<button type="button" class="seat ${selected?'chosen':status} ${changed?'changed':''}" ${click('seat',n)} aria-label="${esc(label)}" title="${esc(label)}" ${!admin?'aria-pressed="'+Boolean(selected)+'"':''} ${(admin?locked||staleDraft:!open||readOnly)?'disabled':''}>${num}${selected&&!mine?.assigned?'<small>'+rank+'</small>':''}${locked?ic('lock'):''}</button>`;
    }
    cols.push(`<div class="col zone-${c<3?1:c<5?2:3} ${c%2?'right':''}"><span class="col-label">${c+1}열</span>${list}</div>`);
  }
  let groups='';
  for(let c=0;c<cols.length;c+=2)groups+=`<div class="group ${!cols[c+1]?'single':''}">${cols[c]}<div class="shelf" aria-label="${c+1}열 오른쪽 책장"><span>책장</span></div>${cols[c+1]||''}</div>`;
  return `<section class="card map"><div class="map-top"><div class="card-title">${ic('seat')}<h2>좌석 배치도</h2><span>총 67석</span></div>
   <div class="legend">${admin?sw('open','공개')+sw('vacant','빈자리')+sw('used','사용 중'):sw('open','선택 가능')+sw('chosen',mine?.assigned?'확정':'선택한 좌석')+sw('used','선택 불가')}${sw('wood','책장')}</div></div>
   <div class="plan ${columns.length===9?'nine':''}"><div class="zone-bar"><span class="zone-1">여자</span><span class="zone-2">혼용</span><span class="zone-3">남자</span></div><div class="floor">${groups}</div><div class="door">${ic('door')}<span>출입문</span></div></div></section>`;
}
function rankList(){
  return `<div class="ranks">${join([0,1,2].map((i)=>`<div class="rank ${picks[i]?'filled':''}"><b>${i+1}순위</b>${picks[i]?`<strong>${picks[i]}번</strong><div class="controls">${iconBtn('up','up','순위 올리기',i,i===0)}${iconBtn('down','down','순위 내리기',i,i===picks.length-1)}${iconBtn('remove','x',picks[i]+'번 삭제',i)}</div>`:'<span>좌석을 선택해 주세요</span>'}</div>`))}</div>`;
}
function resultCard(q){
  return `<section class="card panel"><div class="success"><div class="symbol">${ic(q.assigned?'done':'clock')}</div><h2>${esc(q.name)} 학생</h2>${q.assigned?`<p><strong>${q.assigned}번 좌석</strong></p><p>좌석이 확정되었습니다.</p>`:`<p>신청을 접수했습니다.<br>관리자가 확인하면 이곳에 결과가 표시됩니다.</p>`}</div>
   <div class="result">${join(q.choices.map((n,i)=>`<div class="spread"><span>${i+1}순위</span>${!q.assigned&&state.seats[n-1]!=='open'?'<span class="unavail">현재 선택 불가</span>':''}<b>${n}번</b></div>`))}</div>
   ${q.assigned?'':btn('edit','희망 순위 수정','secondary wide')}</section>`;
}
function renderParent(){
  const q=state.mine;
  const waiting=q&&!editing;
  const count=state.seats.filter(v=>v==='open').length;
  const title=waiting?(q.assigned?'좌석 확정':'신청 내역'):editing?'희망 좌석 수정':'희망 좌석 선택';
  const sub=waiting?(q.assigned?'배치도에서 확정된 좌석 위치를 확인해 주세요.':'좌석이 확정되기 전까지 희망 순위를 수정할 수 있습니다.'):count?`선택 가능한 <strong>${count}석</strong> 중 원하는 좌석을 순서대로 최대 3개까지 선택해 주세요.`:'현재 선택 가능한 좌석이 없습니다. 좌석이 공개되면 자동으로 표시됩니다.';
  const zones=state.student.gender==='female'?'여자 · 혼용':state.student.gender==='male'?'남자 · 혼용':'혼용';
  const expanded=$('#quick')?.open;
  const oldSeat=document.activeElement?.dataset?.act==='seat'?document.activeElement.dataset.value:null;
  main.innerHTML=`<div class="intro"><div><div class="title"><h1>${title}</h1>${live()}</div><p>${sub}</p></div></div>
  <div class="columns">${seatMap()}${!waiting&&count?`<details id="quick" ${expanded?'open':''}><summary>선택 가능한 좌석 목록 (${count}석)</summary><div class="chips">${join(Seats.nums.filter(n=>state.seats[n-1]==='open').map(n=>btn('seat',n+'번'+(picks.includes(n)?' · '+(picks.indexOf(n)+1)+'순위':''),picks.includes(n)?'on':'',n)))}</div></details>`:''}<aside class="side">
  ${waiting?resultCard(q):`<form class="card panel" id="application">
    <div class="spread"><h2>나의 희망 좌석</h2><span class="counter" aria-live="polite">${picks.length} <i>/</i> 3</span></div>
    ${rankList()}
    <div class="student-info">${ic('user')}<span>신청 학생</span><strong>${esc(state.student.name)}</strong></div>
    <div class="zone-info"><span>선택 가능 구역</span><b>${zones}</b></div>
    <button type="button" data-act="review-picks" class="primary wide" id="submit" ${count?'':'disabled'}>${ic('check')} ${editing?'수정 내용 제출':'희망 좌석 제출'}</button>
    ${editing?btn('cancel-edit','수정 취소','link wide'):`<div class="notice">${ic('info')}관리자 확인 후 좌석이 최종 확정됩니다.</div>`}
  </form>`}
  <button class="photo" ${click('photo',0)}><img alt="메디컬로드맵 학습실" src="${pictures.room}"><span class="photo-text"><span>${ic('image')}학습실 사진 보기</span><small>2장</small></span></button>
  </aside></div>`;
  if(oldSeat&&!expanded)document.querySelector('[data-act=seat][data-value="'+oldSeat+'"]')?.focus({preventScroll:true});
}
function changeSeat(n){
  if(mode==='admin'){
    if(staleDraft)return;
    draft=draft||[...state.seats];
    draft[n-1]=draft[n-1]===tool?state.seats[n-1]:tool;
    if(Seats.same(draft,state.seats))draft=null;
    renderAdmin();return;
  }
  if(picks.includes(n))picks=picks.filter(v=>v!==n);
  else if(picks.length<3)picks.push(n);
  else{toast('최대 3개까지 선택할 수 있습니다. 먼저 선택한 좌석을 눌러 해제해 주세요.');return;}
  renderParent();
}
function submission(){
  if(!picks.length){toast('희망 좌석을 한 개 이상 선택해 주세요.');return;}
  const summary=join(picks.map((n,i)=>`<div class="spread"><span>${i+1}순위</span><b>${n}번</b></div>`));
  confirmIt('희망 좌석을 제출할까요?',`<p id="confirmPicks"><b>${esc(state.student.name)}</b> 학생의 희망 순위를 확인해 주세요.</p><div class="result">${summary}</div><p>신청 순위는 관리자 확인 후 최종 확정됩니다.</p>`,'send','제출하기');
}
function adminTools(){
  const seats=draft||state.seats;
  const changed=seats.filter((v,i)=>v!==state.seats[i]).length;
  const counts=join(['open','vacant','used'].map(k=>`<div class="stat"><span>${Seats.stateNames[k]}</span><strong>${seats.filter(v=>v===k).length}석</strong></div>`));
  return `<aside class="side">
   <section class="card panel tools">
    <h2>좌석 상태 설정</h2><div class="counts">${counts}</div>
    <div class="stack">
    ${tabs(['open','vacant','used'].map(k=>[k,'<i class="sw '+k+'"></i>'+Seats.stateNames[k]]),tool,'tool')}
    <p class="hint">상태를 고른 뒤 좌석을 누르세요. 다시 누르면 수정이 취소됩니다. 빈자리는 학부모에게 공개되지 않습니다.</p>
    <div class="sub">${btn('all-open','빈자리 전체 공개','link')}${btn('close-all','전체 공개 중지','link')}${btn('reset',ic('reset')+'초기화','link')}</div>
    ${staleDraft?btn('reset','최신 좌석표 불러오기','primary wide'):btn('save',changed+'석 변경 저장','primary wide','',!changed)}
    </div>
   </section>
   <section class="card panel stack">
     <div class="card-title">${ic('user')}<h2>학생 계정</h2></div>
     <p class="hint">학생 이름과 성별을 등록하면 아이디와 비밀번호가 자동으로 발급됩니다. 학부모에게 로그인 정보를 문자로 보낼 수 있습니다.</p>
     ${btn('new-account',ic('plus')+'학생 계정 발급','primary wide')}
     ${btn('page','계정 관리 · '+state.accounts.length+'명','secondary wide','accounts')}
     ${smsButton()}
   </section>
  </aside>`;
}
const fmtDate=t=>new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(t);
function requests(){
  const qs=state.requests.filter(q=>reqFilter==='all'||Boolean(q.assigned)===(reqFilter==='done'));
  const list=join(qs.map(q=>{
    const account=state.accounts.find(a=>a.id===q.accountId);
    const choice=join(q.choices.map((n,i)=>{
      const taken=state.seats[n-1]==='used'&&q.assigned!==n;
      const wrong=!Seats.allowed(account?.gender,n);
      const hidden=state.seats[n-1]==='vacant';
      return `<div class="choice ${taken||wrong?'blocked':''}"><span>${i+1}순위</span><b>${n}번</b>${wrong||taken||hidden?'<span>'+(wrong?'구역 제한':taken?'사용 중':'비공개')+'</span>':''}</div>`;
    }));
    const label=account?.username;
    const first=q.choices[0];
    const canFirst=account&&Seats.isOpen(state,account,first);
    return `<article class="req">
      <div class="req-name"><div class="row"><b>${esc(q.name)}</b><span class="tag ${q.assigned?'done':''}">${q.assigned?'확정':'대기'}</span></div><div class="meta">${fmtDate(q.updated)} · ${esc(label||'계정 미발급')} · ${Seats.genderText(account?.gender)}</div></div>
      <div class="choices">${choice}</div>
      <div>${q.assigned?`<b class="purple">${q.assigned}번 확정</b>`:canFirst?btn('first','1순위 '+first+'번 확정','primary',q.id):'<span class="meta">1순위 배정 불가</span>'}</div>
      <div class="actions">${btn('assign',q.assigned?'좌석 변경':'직접 배정','secondary',q.id)}${q.assigned?btn('release','확정 취소','link warn',q.id):btn('delete','삭제','link warn',q.id)}</div>
    </article>`;
  }));
  return `<section class="card panel"><div class="spread req-bar"><h2>신청 내역 <span class="purple">${qs.length}</span></h2>${tabs([['pending','확정 대기'],['done','확정 완료'],['all','전체']],reqFilter,'filter')}</div>
    ${list||'<div class="empty">표시할 신청 내역이 없습니다.</div>'}</section>`;
}
function renderAdmin(){
  const searchFocus=document.activeElement?.id==='accountQuery',caret=$('#accountQuery')?.selectionStart;
  const pendingCount=state.requests.filter(q=>!q.assigned).length;
  const focus=document.activeElement?.dataset?.act==='seat'?document.activeElement.dataset.value:null;
  main.innerHTML=`<div class="admin"><div class="intro"><div><div class="title"><h1>좌석 관리</h1>${live()}</div><p>총 67석 중 <strong>${state.seats.filter(v=>v==='open').length}석 공개</strong> · 확정 대기 ${pendingCount}건</p></div>
   ${tabs([['map',ic('grid')+'좌석 설정'],['accounts',ic('user')+'학생 계정'],['list',ic('seat')+'신청 내역 ('+pendingCount+')']],page,'page','tabs')}</div>
   ${page==='map'?`<div class="columns">${seatMap(true)}${adminTools()}</div>`:page==='accounts'?accountPage():requests()}</div>`;
  if(searchFocus&&$('#accountQuery')){$('#accountQuery').focus({preventScroll:true});$('#accountQuery').setSelectionRange(caret,caret);}
  if(focus)$('[data-act=seat][data-value="'+focus+'"]')?.focus({preventScroll:true});
}
function accountPage(){
  return `<section class="card panel">
    <div class="spread req-bar"><h2>학생 계정 <span class="purple">${state.accounts.length}</span></h2>${btn('new-account',ic('plus')+'학생 계정 발급','primary')}</div>
    <div class="search-tools"><div class="acct-search"><input aria-label="학생 이름 또는 아이디 검색" type="search" placeholder="학생 이름 또는 아이디 검색" id="accountQuery" value="${esc(query)}"></div>
      ${state.issuedView?btn('codes',ic('eye')+'아이디 · 비밀번호 보기','secondary codes-link'):''}${smsButton()}</div>
    <div id="accountRows">${accountRows()}</div>
  </section>`;
}
// Keep issued codes out of state, the normal refresh loop, and browser storage.
let codesTimer, codesRequest=0;
function hideCodes(){
  codesRequest++;
  clearTimeout(codesTimer);
  if(modal.className==='codes-dialog'||modal.className==='codes-auth'){
    modal.close();
    modal.innerHTML='';
    modal.className='';
  }
}
function codeSearch(value){
  const term=value.trim().toLowerCase();
  let hits=0;
  for(const row of modal.querySelectorAll('[data-search-code]')){
    row.hidden=!row.dataset.searchCode.includes(term);
    if(!row.hidden)hits++;
  }
  $('#codeCount').textContent=hits+'명';
  $('#codeEmpty').hidden=!!hits;
}
function codeTable(rows){
  const accounts=new Map(state.accounts.map(a=>[a.id,a]));
  if(rows.length!==accounts.size||rows.some(r=>accounts.get(r.id)?.version!==r.version)){
    hideCodes();toast('계정이 변경되었습니다. 목록을 다시 열어 주세요.');return;
  }
  let old=false;
  const body=join(rows.map(r=>{
    const a=accounts.get(r.id);
    const issued=r.status==='issued';
    const legacy=r.status==='legacy';
    if(legacy)old=true;
    const status=issued?`<b class="login-code code-value">${esc(r.pin)}</b>`:
      legacy?btn('reset-pin','재발급','link code-reset',a.id):
      r.status==='unissued'?btn('reset-pin','계정 발급','link code-reset',a.id):'<span class="code-error">조회 불가</span>';
    return `<tr data-search-code="${esc((a.name+' '+(a.username||'')).toLowerCase())}">
      <th scope="row">${esc(a.name)}${!a.active&&a.username?'<small>중지</small>':''}</th>
      <td class="login-code">${esc(a.username||'—')}</td><td>${status}</td></tr>`;
  }));
  show('아이디 · 비밀번호',`
    <div class="code-search"><input id="codeQuery" type="search" aria-label="이름 또는 아이디 검색" placeholder="이름 또는 아이디 검색" autocomplete="off" value="${esc(query)}"><span id="codeCount" aria-live="polite">${rows.length}명</span></div>
    <div class="code-scroll" tabindex="0" role="region" aria-label="학생별 발급 정보">
      <table><thead><tr><th scope="col">학생 이름</th><th scope="col">아이디</th><th scope="col">비밀번호</th></tr></thead>
      <tbody>${body}</tbody></table>
      <p id="codeEmpty" ${rows.length?'hidden':''}>${rows.length?'검색 결과가 없습니다.':'아직 발급된 학생 계정이 없습니다.'}</p>
    </div>
    ${old?'<p class="legacy-note">이전 방식으로 발급한 비밀번호는 조회할 수 없습니다. 재발급하면 기존 비밀번호가 변경됩니다.</p>':''}
    <div class="spread code-foot"><span>${ic('clock')} 90초 후 자동으로 닫힙니다.</span>${btn('close','닫기','secondary')}</div>`,'','codes-dialog');
  if(query)codeSearch(query);
  modal.scrollTop=0;
  clearTimeout(codesTimer);
  codesTimer=setTimeout(hideCodes,90000);
}
async function openCodes(verify=false){
  if(pending||mode!=='admin')return;
  const input=verify?$('#confirmAdmin'):null;
  if(verify&&!input?.value){error('관리자 비밀번호를 입력해 주세요.');return;}
  const id=++codesRequest;
  const gen=generation;
  pending=true;
  try{
    const params=input?{password:input.value}:{};
    if(input)input.value='';
    const result=await api('issued-codes',params);
    if(id!==codesRequest||gen!==generation||document.hidden)return;
    if(result.reauth){
      show('관리자 확인',`<form id="codesForm" class="stack" method="post">
        <p>학생 로그인 정보를 보려면 관리자 비밀번호를 다시 입력해 주세요.</p>
        <label class="field">관리자 비밀번호<input id="confirmAdmin" type="password" autocomplete="current-password" required></label>
        ${btn('verify-codes','발급 정보 보기','primary wide')}</form>`,'','codes-auth');
      $('#confirmAdmin').focus();
    }else codeTable(result.rows);
  }catch(e){
    if(gen===generation&&id===codesRequest){handleError(e);$('#confirmAdmin')?.focus();}
  }finally{
    pending=false;
    if(refreshQueued){refreshQueued=false;refresh();}
  }
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)hideCodes();});
window.addEventListener('pagehide',hideCodes);

function accountRows(){
  const list=state.accounts.filter(a=>(a.name+' '+(a.username||'')).toLowerCase().includes(query.trim().toLowerCase()));
  return join(list.map(a=>{
    const q=state.requests.find(q=>q.accountId===a.id);
    const count=Seats.nums.filter(n=>Seats.isOpen(state,a,n)).length;
    const info=q?.assigned?q.assigned+'번 확정':q?'신청 완료':'신청 전';
    return `<article class="account-row">
      <div class="acct-who"><div class="row"><b>${esc(a.name)}</b><span class="gender-tag ${a.gender||'unset'}">${Seats.genderText(a.gender)}</span></div><span class="login-code">${esc(a.username||'계정 미발급')}</span></div>
      <div class="acct-where"><span class="tag ${a.active?'done':''}">${a.active?info:'로그인 중지'}</span>
      <span class="meta">${a.limit?'개별 지정':'가능 구역 전체'} · 현재 ${count}석</span>
      ${a.sms?`<span class="sms-history ${a.sms.status==='accepted'?'ok':''}">${a.sms.status==='accepted'?'문자 접수':'접수 미확인'} · ${esc(a.sms.last4)} · ${fmtDate(a.sms.at)}</span>`:''}</div>
      <div class="actions">${btn('edit-account','정보 · 좌석 수정','secondary',a.id)}${btn('reset-pin',a.username?'재발급 · 문자 발송':'계정 발급','secondary',a.id)}
      ${a.username?btn('set-active',a.active?'중지':'재개','link',a.id):''}${q?'':btn('delete-account','삭제','link warn',a.id)}</div>
    </article>`;
  }))||'<p class="empty">'+(state.accounts.length?'검색 결과가 없습니다.':'학생 계정을 발급하면 이곳에 표시됩니다.')+'</p>';
}
function accountEditor(account){
  editingAccount={id:account?.id,version:account?.version,seatsRev:state.seatsRev,
    gender:account?.gender||'',open:Seats.nums.filter(n=>state.seats[n-1]==='open'),
    selected:[...(account?.limit||[])],restricted:!!account?.limit,previous:account?.limit||[]};
  const genderInputs=join([['female','여학생'],['male','남학생']].map(([value,label])=>
    `<label><input type="radio" name="gender" value="${value}" required ${editingAccount.gender===value?'checked':''}><span>${label}</span></label>`));
  show(account?'학생 정보 · 공개 좌석 수정':'학생 계정 발급',`
    <form id="accountForm" class="stack">
      <label class="field">학생 이름<input id="accountName" autocomplete="off" placeholder="학생 이름을 입력해 주세요" maxlength="30" required value="${esc(account?.name||'')}"></label>
      ${account?'':mobileField('accountPhone','',true)}
      <fieldset class="gender-field"><legend>성별</legend><div>${genderInputs}</div></fieldset>
      <div><h3>공개 범위</h3><div id="scopeTabs"></div></div>
      <p class="hint" id="scopeAll"></p>
      <div id="scopeSome">
        <div class="spread"><b id="limitCount"></b>${btn('select-all','전체 선택 · 해제','link')}</div>
        <div id="zoneChoices"></div>
      </div>
      ${account?'':'<p class="hint">발급 후 문자를 확인하고 보낼 수 있습니다. 휴대폰 번호는 발송 시 끝 4자리만 기록됩니다.</p>'}
      <button type="button" data-act="save-account" class="primary wide">${account?'수정 내용 저장':'계정 발급하기'}</button>
    </form>`,'','large');
  showScope();$('#accountName').focus();
}
function showScope(){
  const {gender,restricted,selected,open,previous}=editingAccount;
  const available=open.filter(n=>Seats.allowed(gender,n));
  const ready=Seats.genderSet(gender);
  const caption=gender==='female'?'여자석과 혼용석':'남자석과 혼용석';
  $('#scopeTabs').innerHTML=tabs([['all','가능 구역 전체'],['some','좌석 직접 지정']],restricted?'some':'all','scope');
  $('#scopeAll').textContent=ready?caption+' 중 현재 '+available.length+'석이 공개되어 있습니다.'+(restricted?' 지정한 자리만 선택할 수 있습니다.':' 앞으로 공개하는 자리도 포함됩니다.'):'성별을 선택하면 학생이 이용할 수 있는 좌석이 표시됩니다.';
  $('#scopeSome').hidden=!ready||!restricted;
  if(!ready||!restricted)return;
  $('#limitCount').textContent=selected.length+'석 지정';
  const groups=['여자','혼용','남자'].map(zone=>{
    const numbers=Seats.nums.filter(n=>Seats.zone(n)===zone&&Seats.allowed(gender,n)&&(open.includes(n)||previous.includes(n)));
    return numbers.length?`<div class="zone-line"><b>${zone}</b><div class="chips">${join(numbers.map(n=>btn('limit',n+'번'+(open.includes(n)?'':' (닫힘)'),selected.includes(n)?'on':'',n)))}</div></div>`:'';
  }).join('');
  const focus=document.activeElement?.dataset?.act==='limit'?document.activeElement.dataset.value:null;
  $('#zoneChoices').innerHTML=groups||'<p class="hint">해당 구역에 공개된 좌석이 없습니다.</p>';
  for(const el of modal.querySelectorAll('[data-act="limit"]')){
    el.setAttribute('aria-pressed',String(selected.includes(Number(el.dataset.value))));
    if(focus===el.dataset.value)el.focus({preventScroll:true});
  }
}
async function createOrEdit(){
  const {id,version,gender,selected,restricted,seatsRev}=editingAccount;
  const name=$('#accountName').value.trim();
  if(!name)return error('학생 이름을 입력해 주세요.');
  const phone=$('#accountPhone')?.value.trim()||'';
  if(phone&&!/^010\d{8}$/.test(cleanMobile(phone))){
    $('#accountPhone').focus();return error('학부모 휴대폰 번호 11자리를 확인해 주세요.');
  }
  if(!Seats.genderSet(gender))return error('학생 성별을 선택해 주세요.');
  if(restricted&&!selected.length)return error('공개할 좌석을 한 개 이상 선택해 주세요.');
  return save(id?'edit-account':'create-account',{id,version,seatsRev,name,gender,limit:restricted?selected:null},issued=>{
    if(id){toast('학생 정보를 저장했습니다.');return;}
    query='';page='accounts';renderAdmin();issuedDialog(issued,formatMobile(phone));
  });
}
function smsButton(){
  const sms=state.sms;
  const ready=sms?.configured;
  return btn('sms-status',ic('sms')+'쿨SMS <span class="connection">'+(ready?'연결됨':'연결 확인')+'</span>','sms-link'+(ready?' ready':''));
}
function smsInfo(sms,balance,point){
  const amounts=Number.isFinite(balance)?`<div class="credential">
    <span>잔액</span><b>${balance.toLocaleString('ko-KR')}원</b>
    ${Number.isFinite(point)?`<span>포인트</span><b>${point.toLocaleString('ko-KR')}P</b>`:''}</div>`:'';
  return `<div class="stack">
    <div class="row"><span class="tag ${sms?.configured?'done':''}">${sms?.configured?'연결됨':'연결 확인 필요'}</span>
    ${sms?.senderEnd&&!sms.alternatives?.length?`<b>발신번호 끝 ${esc(sms.senderEnd)}번</b>`:''}</div>
    ${sms?.alternatives?.length?'<p>인증된 발신번호 '+sms.alternatives.map(i=>esc(i.mask)).join(', ')+'</p>':''}
    <p>${esc(sms?.message)}</p>${amounts}
    <p>벌점 앱과 같은 쿨SMS 계정을 사용합니다. 학생 계정을 발급한 뒤 학부모 번호와 안내문을 확인하고 발송하세요.</p>
    ${btn('sms-check',ic('reset')+'연결 상태 · 잔액 조회','secondary wide')}</div>`;
}
async function checkSms(el){
  pending=true;
  const label=el.innerHTML;
  $('#modalError').textContent='';
  el.disabled=true;el.textContent='확인 중…';
  try{
    const {sms,balance,point}=await api('sms-check');
    state.sms=sms;
    renderAdmin();
    if($('#delivery')){
      $('#delivery').innerHTML=deliveryControls();
      if(sms.configured)$('#parentPhone').focus();
    }else show('쿨SMS 문자 발송',smsInfo(sms,balance,point),btn('close','닫기'));
  }finally{
    pending=false;el.disabled=false;el.innerHTML=label;
    if(refreshQueued){refreshQueued=false;refresh();}
  }
}
const cleanMobile=raw=>raw.trim().replace(/[ -]/g,'');
const formatMobile=raw=>cleanMobile(raw).replace(/^(010)(\d{4})(\d{4})$/,'$1-$2-$3');
function mobileField(id,number='',optional=false){
  return `<label class="field"><span>학부모 휴대폰 번호${optional?' <small>선택</small>':''}</span>
    <input type="tel" id="${id}" autocomplete="off" maxlength="15" placeholder="010-0000-0000" value="${esc(number)}"></label>`;
}
function deliveryControls(){
  if(!state.sms?.configured)return `<div class="stack">
    <p class="local-warning">${esc(state.sms?.message||'쿨SMS 연결을 확인해 주세요.')}</p>
    ${btn('sms-check','쿨SMS 연결 다시 확인','secondary wide')}</div>`;
  const choices=state.sms.alternatives||[];
  const sender=choices.length?`<label class="field">인증된 발신번호
    <select id="smsFrom"><option value="">발신번호를 선택해 주세요</option>
    ${choices.map(i=>`<option value="${esc(i.id)}">${esc(i.mask)}</option>`).join('')}</select></label>`:'';
  return `${sender}<p class="hint">${choices.length?'':'발신번호 끝 '+esc(state.sms.senderEnd)+'번 · '}쿨SMS 장문 1건이 발송됩니다.</p>
    ${btn('send-invite',ic('sms')+'쿨SMS 문자 발송','primary wide')}
    <p id="deliveryStatus" role="status"></p>`;
}
function issuedDialog(issued,phone=''){
  const a=state.accounts.find(a=>a.username===issued.username);
  const local=/^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  show('로그인 정보 발급 완료',`
    <div class="credential"><span>학생</span><b>${esc(a.name)}</b><span>아이디</span><b class="login-code">${esc(issued.username)}</b><span>비밀번호</span><b class="login-code" id="issuedPin">${esc(issued.pin)}</b></div>
    <p class="issue-hint">${state.issuedView?'학생 계정 탭에서 로그인 정보를 다시 볼 수 있습니다.':'비밀번호는 이 창에서만 확인할 수 있습니다.'} 발급 후 15분 이내에 발송해 주세요.</p>
    ${mobileField('parentPhone',phone)}
    <label class="field"><span class="spread">문자 미리보기 <small>장문 · LMS</small></span><textarea id="smsText" rows="6" readonly>${esc(issued.message)}</textarea></label>
    ${local?'<p class="local-warning">현재 주소는 이 PC에서만 열립니다. 운영 서버에서 발송해 주세요.</p>':''}
    <div id="delivery" data-token="${esc(issued.token)}">${local?'':deliveryControls()}</div>
    <div class="sms-actions">${btn('copy-sms',ic('copy')+'안내문 복사','secondary')}${local?'':btn('open-sms',ic('sms')+'문자 앱 열기','secondary')}</div>
    <p id="smsNote" role="status"></p>`,'','large invite-dialog');
  modal.scrollTop=0;
}
async function sendInvite(el){
  const input=$('#parentPhone');
  const receiver=cleanMobile(input.value);
  if(!/^010\d{8}$/.test(receiver)){
    input.focus();return error('010으로 시작하는 휴대폰 번호 11자리를 입력해 주세요.');
  }
  const from=$('#smsFrom');
  if(from&&!from.value){from.focus();return error('인증된 발신번호를 선택해 주세요.');}
  if(from)from.disabled=true;
  input.value=formatMobile(receiver);
  const delivery=$('#delivery');
  const finish=accepted=>{
    delivery.innerHTML=`<div class="delivery-result ${accepted?'ok':'unsure'}" role="status">
      ${ic(accepted?'done':'info')}<div><b>${accepted?'쿨SMS 발송 접수 완료':'접수 여부 미확인'}</b>
      <p>${accepted?'끝자리 '+receiver.slice(-4)+'번으로 장문 1건을 접수했습니다.':'중복 발송을 막기 위해 쿨SMS 전송 내역을 먼저 확인해 주세요.'}</p></div></div>
      ${btn('close','확인','primary wide')}`;
    $('#smsNote').textContent='';
    $('.sms-actions').hidden=true;
    delete delivery.dataset.token;
  };
  pending=true;input.readOnly=true;el.disabled=true;
  $('#modalError').textContent='';$('#deliveryStatus').textContent='';
  el.textContent='발송 요청 중…';
  try{
    const {receipt}=await api('send-invite',{token:delivery.dataset.token,pin:$('#issuedPin').textContent,receiver,senderChoice:from?.value});
    finish(receipt.status==='accepted');
  }catch(e){
    if(!e.status||e.status>=500)finish(false);
    else{
      if(from)from.disabled=false;
      el.disabled=e.status===409;input.readOnly=false;
      el.textContent=e.status===409?'발송 불가':'다시 발송하기';
      handleError(e);
    }
  }finally{
    pending=false;refreshQueued=false;refresh();
  }
}
async function copySms(){
  const field=$('#smsText');
  let ok=false;
  try{await navigator.clipboard.writeText(field.value);ok=true;}
  catch{field.focus();field.select();try{ok=document.execCommand('copy');}catch{}}
  if($('#smsNote'))$('#smsNote').textContent=ok?'복사했습니다. 문자 앱에 붙여넣어 전송하세요.':'안내문을 선택한 뒤 직접 복사해 주세요.';
}
function assignment(id,act){
  const q=state.requests.find(r=>r.id===id);
  if(!q)return;
  frozenRequest={id,version:q.version,seatsRev:state.seatsRev};
  const name='<b>'+esc(q.name)+'</b> 학생';
  if(act==='delete')return confirmIt('신청 내역을 삭제할까요?',`<p>${name}의 신청 내역을 삭제합니다. 학생 계정은 유지되며 삭제한 신청은 복구할 수 없습니다.</p>`,'delete-ok','삭제','danger');
  if(act==='release')return confirmIt('좌석 확정을 취소할까요?',`<p>${name}의 ${q.assigned}번 좌석이 비공개 빈자리로 돌아가고 신청은 대기 상태가 됩니다.</p>`,'release-ok','확정 취소','danger');
  const account=state.accounts.find(a=>a.id===q.accountId);
  const first=q.choices[0];
  if(act==='first'){
    frozenRequest.seat=first;
    return confirmIt('1순위 좌석 확정',`<p>${name}에게 1순위인 <b>${first}번</b>을 배정합니다. 이 좌석은 즉시 선택 목록에서 빠집니다.</p>`,'assign-ok','확정하기');
  }
  const options=[...new Set([...q.choices,...Seats.nums])].filter(n=>Seats.allowed(account?.gender,n)&&state.seats[n-1]!=='used');
  const opts=join(options.map(n=>`<option value="${n}">${n}번 · ${Seats.zone(n)} · ${q.choices.includes(n)?q.choices.indexOf(n)+1+'순위 · ':''}${state.seats[n-1]==='open'?'공개':'비공개 빈자리'}</option>`));
  show('좌석 직접 배정',`<p>${name}의 희망 순위는 ${q.choices.map(n=>n+'번').join(' → ')}입니다.</p>
    ${opts?`<label class="field">배정할 좌석<select id="assignSeat">${opts}</select></label><p>해당 학생이 이용할 수 있는 구역의 빈자리만 표시됩니다. ${q.assigned?'기존 '+q.assigned+'번은 비공개 빈자리로 돌아갑니다.':''}</p>`:'<p>배정 가능한 빈자리가 없습니다.</p>'}`,
    btn('close','취소')+(opts?btn('assign-ok','좌석 확정','primary'):''));
}
function guardDraft(){
  if(draft){toast('변경한 좌석을 저장하거나 초기화해 주세요.');return true;}
  return false;
}
async function handle(act,v,el){
  const n=Number(v);
  switch(act){
    case 'sign-in':return signIn();
    case 'codes':return openCodes();
    case 'verify-codes':return openCodes(true);
    case 'review-picks':return submission();
    case 'save-account':return createOrEdit();
    case 'retry':return enter(mode);
    case 'close':hideCodes();modal.close();return;
    case 'help':return help();
    case 'admin':return login(true);
    case 'student-login':return login(false);
    case 'reveal':{
      const pass=$('#password'),reveal=pass.type==='password';pass.type=reveal?'text':'password';
      el.innerHTML=ic(reveal?'hide':'eye');el.title=reveal?'비밀번호 숨기기':'비밀번호 보기';
      el.setAttribute('aria-label',el.title);return;
    }
    case 'exit':
      if(guardDraft())return;
      await api('logout');return login(false);
    case 'photo':return photo(n);
    case 'seat':return changeSeat(n);
    case 'remove':picks.splice(n,1);return renderParent();
    case 'up':case 'down':{
      const j=act==='up'?n-1:n+1;
      if(j>=0&&j<picks.length)[picks[j],picks[n]]=[picks[n],picks[j]];
      return renderParent();
    }
    case 'edit':
      editing=true;picks=state.mine.choices.filter(n=>state.seats[n-1]==='open');
      if(picks.length!==state.mine.choices.length)toast('현재 선택할 수 없는 좌석은 제외했습니다.');
      return renderParent();
    case 'cancel-edit':editing=false;picks=[];return renderParent();
    case 'send':return save('submit',{choices:picks,studentId:state.student.id,layoutRev:state.layoutRev,version:expectedVersion},()=>toast('희망 좌석을 접수했습니다.'));
    case 'page':if(guardDraft())return;page=v;return renderAdmin();
    case 'filter':reqFilter=v;return renderAdmin();
    case 'tool':tool=v;return renderAdmin();
    case 'reset':draft=null;staleDraft=false;return renderAdmin();
    case 'all-open':case 'close-all':
      if(staleDraft)return toast('먼저 최신 좌석표를 불러와 주세요.');
      draft=(draft||state.seats).map(s=>s==='used'?s:act==='all-open'?'open':'vacant');
      if(Seats.same(draft,state.seats))draft=null;
      return renderAdmin();
    case 'save':{
      if(!draft||staleDraft)return;
      const changes=draft.filter((s,i)=>s!==state.seats[i]).length;
      const unavailable=state.requests.filter(q=>!q.assigned&&q.choices.some(n=>draft[n-1]!=='open'&&state.seats[n-1]==='open')).length;
      return confirmIt('좌석 변경 저장',`<p>${changes}석을 변경하면 총 <b>${draft.filter(s=>s==='open').length}석</b>이 공개됩니다.</p>${unavailable?'<p>대기 중인 신청 '+unavailable+'건에 포함된 좌석이 닫힙니다. 기존 희망 순위는 보존됩니다.</p>':''}`,'save-ok','저장하기');
    }
    case 'save-ok':
      if(staleDraft){modal.close();return toast('최신 좌석표를 불러와 주세요.');}
      return save('seats',{seats:draft,seatsRev:state.seatsRev},()=>toast('좌석 상태를 저장했습니다.'));
    case 'new-account':if(!guardDraft())accountEditor(null);return;
    case 'scope':editingAccount.restricted=v==='some';return showScope();
    case 'limit':{
      if(!Seats.allowed(editingAccount.gender,n))return;
      const selected=editingAccount.selected;
      editingAccount.selected=selected.includes(n)?selected.filter(x=>x!==n):[...selected,n].sort((x,y)=>x-y);
      return showScope();
    }
    case 'select-all':editingAccount.selected=editingAccount.selected.length?[]:editingAccount.open.filter(x=>Seats.allowed(editingAccount.gender,x));return showScope();
    case 'sms-status':return show('쿨SMS 문자 발송',smsInfo(state.sms),btn('close','닫기'));
    case 'sms-check':return checkSms(el);
    case 'send-invite':return sendInvite(el);
    case 'copy-sms':return copySms();
    case 'open-sms':{
      const ios=/iPhone|iPad|iPod/.test(navigator.userAgent);
      $('#smsNote').textContent='앱이 열리지 않거나 본문이 비어 있으면 안내문을 복사해 사용하세요.';
      const phone=cleanMobile($('#parentPhone').value);
      if(phone&&!/^010\d{8}$/.test(phone))return error('학부모 휴대폰 번호를 확인해 주세요.');
      location.href='sms:'+phone+(ios?'&':'?')+'body='+encodeURIComponent($('#smsText').value);
      return;
    }
    case 'edit-account':case 'reset-pin':case 'set-active':case 'delete-account':{
      const a=state.accounts.find(i=>i.id===v);
      if(!a)return toast('학생 목록을 새로 확인해 주세요.');
      if(act==='edit-account')return accountEditor(a);
      if(act==='reset-pin'&&!Seats.genderSet(a.gender)){
        accountEditor(a);error('먼저 성별을 저장한 후 발급해 주세요.');return;
      }
      accountAction={act,id:a.id,version:a.version,active:!a.active};
      const student='<b>'+esc(a.name)+'</b> 학생';
      if(act==='reset-pin')return confirmIt(a.username?'비밀번호 재발급':'계정 발급',`<p>${student}의 로그인 정보를 발급합니다. ${a.username?'아이디와 신청 내역은 유지되며 기존 비밀번호와 로그인은 만료됩니다. 발급 후 학부모 번호를 입력해 문자를 보낼 수 있습니다. 중지된 계정이라면 다시 활성화됩니다.':'기존 신청과 배정 기록이 연결됩니다.'}</p>`,'account-ok','발급하기');
      if(act==='delete-account')return confirmIt('학생 계정 삭제',`<p>${student}의 계정을 영구 삭제합니다. 복구할 수 없습니다.</p>`,'account-ok','삭제','danger');
      return confirmIt(a.active?'학생 로그인 중지':'학생 로그인 재개',`<p>${student}의 로그인을 ${a.active?'중지':'재개'}합니다. 기존 신청 내역은 유지됩니다.</p>`,'account-ok',a.active?'중지':'재개');
    }
    case 'account-ok':{
      const {act,...params}=accountAction;
      return save(act,params,issued=>issued?issuedDialog(issued):toast('계정 변경 사항을 저장했습니다.'));
    }
    case 'first':case 'assign':case 'release':case 'delete':return assignment(v,act);
    case 'assign-ok':return save('assign',{...frozenRequest,seat:frozenRequest.seat||Number($('#assignSeat')?.value)},()=>{reqFilter='done';renderAdmin();toast('좌석을 확정했습니다.');});
    case 'release-ok':return save('release',frozenRequest,()=>{reqFilter='pending';renderAdmin();toast('확정을 취소했습니다.');});
    case 'delete-ok':return save('delete',frozenRequest,()=>toast('신청 내역을 삭제했습니다.'));
  }
}
document.addEventListener('change',e=>{
  if(e.target.name==='gender'&&e.target.form?.id==='accountForm'){
    editingAccount.gender=e.target.value;
    editingAccount.selected=editingAccount.selected.filter(n=>Seats.allowed(editingAccount.gender,n));
    $('#modalError').textContent='';
    showScope();
  }
});
document.addEventListener('input',e=>{
  if(['accountPhone','parentPhone'].includes(e.target.id)){
    const raw=e.target.value;
    if(/^010\d{8}$/.test(cleanMobile(raw)))e.target.value=formatMobile(raw);
    $('#modalError').textContent='';
  }
  if(e.target.id==='loginId')e.target.value=e.target.value.toUpperCase();
  if(e.target.id==='codeQuery')codeSearch(e.target.value);
  if(e.target.id==='accountQuery'){
    query=e.target.value;
    $('#accountRows').innerHTML=accountRows();
  }
});
modal.addEventListener('cancel',e=>{if(pending)e.preventDefault();});
modal.addEventListener('close',()=>{if(!modal.open){clearTimeout(codesTimer);modal.innerHTML='';modal.className='';}});
document.addEventListener('click',e=>{
  const el=e.target.closest('[data-act]');
  if(!el||el.disabled||pending)return;
  handle(el.dataset.act,el.dataset.value,el).catch(handleError);
});
async function signIn(){
  if(pending||mode!=='login')return;
  const username=$('#loginId')?.value.trim().toUpperCase();
  const password=$('#password').value;
  if(!adminLogin&&!/^[A-Z]{3}[0-9]{4}$/.test(username)){
    error('아이디는 영문 3자와 숫자 4자리입니다.');$('#loginId').focus();return;
  }
  if(!password||(!adminLogin&&!/^[0-9]{6}$/.test(password))){
    error(adminLogin?'관리자 비밀번호를 입력해 주세요.':'숫자 6자리 비밀번호를 입력해 주세요.');$('#password').focus();return;
  }
  const button=$('#loginSubmit');
  const next=adminLogin?'admin':'parent';
  try{
    pending=true;$('#loginError').textContent='';
    button.disabled=true;button.textContent='로그인 중…';
    await api('login',{username,password});
    pending=false;
    await enter(next);
  }catch(err){
    handleError(err);
  }finally{
    pending=false;
    button.disabled=false;button.textContent='로그인';
  }
}
// 폼 전송을 제한하는 웹뷰에서도 버튼 클릭과 Enter 키가 동일한 함수를 실행한다.
function performFormAction(form){
  if(pending)return;
  if(form?.id==='login')return signIn();
  if(form?.id==='codesForm')return openCodes(true);
  if(form?.id==='accountForm')return createOrEdit();
  if(form?.id==='application')return submission();
}
document.addEventListener('submit',e=>{
  e.preventDefault();
  performFormAction(e.target);
});
document.addEventListener('keydown',e=>{
  if(e.key!=='Enter'||e.isComposing||e.repeat||e.target.tagName!=='INPUT'||!e.target.form)return;
  e.preventDefault();
  performFormAction(e.target.form);
});
window.addEventListener('beforeunload',e=>{if(draft){e.preventDefault();e.returnValue='';}});
if(location.protocol==='http:'||location.protocol==='https:'){
  setInterval(()=>{if(!document.hidden)refresh();},12000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
  window.addEventListener('online',()=>refresh());
  window.addEventListener('offline',()=>setOnline(false));
}
if(location.protocol==='file:'){
  main.innerHTML='<section class="card welcome"><h1>서버 연결이 필요합니다</h1><p>프로젝트 폴더에서 npm start를 실행한 뒤 http://localhost:3000 주소를 열어 주세요.</p></section>';
}else login(location.pathname===mount+'/admin');
