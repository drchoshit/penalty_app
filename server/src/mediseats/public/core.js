/* 좌석 공개와 배정에 관한 모든 변경은 서버에서 검증한다. */
const Seats = (() => {
  const layouts = {
    nine: [7,7,8,8,7,7,7,8,8]
  };
  const nums = Array.from({length:67},(_,i)=>i+1);
  const valid = n => Number.isInteger(n) && n>=1 && n<=67;
  const stateNames = {vacant:'빈자리', open:'공개', used:'사용 중'};
  const assert = (yes, message, status=400) => { if (!yes) throw Object.assign(new Error(message),{status}); };
  const clean = (s,max=30) => {
    assert(typeof s==='string' && s.trim() && s.trim().length<=max && !/[\p{Cc}\p{Cf}]/u.test(s),'이름 또는 구분명을 확인해 주세요.');
    return s.trim();
  };
  const same = (a,b) => JSON.stringify(a)===JSON.stringify(b);
  const zone=n=>n<=22?'여자':n<=37?'혼용':'남자';
  const genderSet=g=>g==='female'||g==='male';
  const genderText=g=>g==='female'?'여학생':g==='male'?'남학생':'성별 미설정';
  // 구버전에서 성별이 비어 있는 계정은 혼용석만 허용한다.
  const allowed=(g,n)=>valid(n)&&(zone(n)==='혼용'||(g==='female'&&zone(n)==='여자')||(g==='male'&&zone(n)==='남자'));
  function init() {
    return {rev:0,seatsRev:0,layoutRev:0,columns:[...layouts.nine],
      seats:nums.map(()=> 'vacant'),accounts:[],requests:[]};
  }
  // 링크 기반으로 접수된 기록은 보존하되, 새 계정 발급 전까지 로그인은 차단한다.
  function migrate(s,key){
    if(Array.isArray(s.accounts))return s;
    s.accounts=[];
    for(const q of s.requests){
      const link=s.invites?.find(i=>i.id===q.link);
      const id=key();
      s.accounts.push({id,username:null,name:q.name,limit:link?.limit??null,active:false,version:1});
      q.accountId=id;delete q.link;delete q.device;
    }
    delete s.common;delete s.invites;
    return s;
  }
  function credentials(s,randomInt,existing=null){
    const digits=n=>String(randomInt(10**n)).padStart(n,'0');
    let username=existing;
    if(!username){
      do {
        username=Array.from({length:3},()=>String.fromCharCode(65+randomInt(26))).join('')+digits(4);
      } while(s.accounts.some(a=>a.username===username));
    }
    return {username,pin:digits(6)};
  }
  const isOpen=(s,a,n)=>allowed(a.gender,n)&&s.seats[n-1]==='open' && (a.limit===null||a.limit.includes(n));
  function student(s,auth){
    const a=s.accounts.find(x=>x.id===auth.accountId);
    assert(a?.active,'다시 로그인해 주세요.',401);
    return a;
  }
  function view(s,auth) {
    const base={rev:s.rev,columns:s.columns,layoutRev:s.layoutRev};
    if(auth.admin) return {...base,seats:s.seats,seatsRev:s.seatsRev,requests:s.requests,
      accounts:s.accounts.map(({secret,...rest})=>rest)};
    const a=student(s,auth),q=s.requests.find(r=>r.accountId===a.id);
    return {...base,student:{id:a.id,name:a.name,gender:a.gender??null},seats:nums.map(n=>isOpen(s,a,n)?'open':'closed'),
      mine:q?{name:a.name,choices:q.choices,assigned:q.assigned,version:q.version}:null};
  }
  // 성공한 작업만 커밋할 수 있도록 복사본에 적용한다.
  function apply(old,auth,b,key,issue) {
    const s=structuredClone(old);
    const stale='다른 화면에서 내용이 바뀌었습니다. 최신 상태를 확인하고 다시 시도해 주세요.';
    const checkSeats=()=>assert(b.seatsRev===s.seatsRev,stale,409);
    if(b.action==='submit') {
      assert(!auth.admin,'학생 계정으로 로그인해 주세요.',403);
      const l=student(s,auth);
      assert(b.studentId===l.id,'로그인한 학생이 변경되었습니다. 다시 로그인해 주세요.',401);
      const q=s.requests.find(r=>r.accountId===l.id);
      assert(!q?.assigned,'이미 확정된 좌석입니다.',409);
      assert(b.version===(q?.version??0) && b.layoutRev===s.layoutRev, stale,409);
      const choices=b.choices;
      assert(Array.isArray(choices)&&choices.length>=1&&choices.length<=3&&new Set(choices).size===choices.length&&choices.every(valid),'서로 다른 좌석을 1~3개 선택해 주세요.');
      assert(choices.every(n=>isOpen(s,l,n)),'선택할 수 없는 좌석이 있습니다. 좌석표를 확인해 주세요.',409);
      const values={name:l.name,choices,version:b.version+1,updated:Date.now()};
      if(q) Object.assign(q,values);
      else s.requests.unshift({...values,id:key(),accountId:l.id,assigned:null});
    } else {
      assert(auth.admin,'관리자 로그인이 필요합니다.',401);
      switch (b.action) {
        case 'seats': {
          checkSeats();
          const assigned=new Set(s.requests.map(q=>q.assigned));
          assert(Array.isArray(b.seats)&&b.seats.length===67&&b.seats.every(v=>Object.hasOwn(stateNames,v)&&typeof v==='string'),'좌석 상태를 확인해 주세요.');
          assert(nums.every(n=>!assigned.has(n)||b.seats[n-1]==='used'),'확정 좌석은 신청 내역에서 변경해 주세요.',409);
          s.seats=b.seats;
          s.seatsRev++;
          break;
        }
        case 'create-account':
        case 'edit-account':
        case 'reset-pin':
        case 'set-active':
        case 'delete-account': {
          const creating=b.action==='create-account';
          const a=creating?{id:key(),version:0,active:true}:s.accounts.find(i=>i.id===b.id);
          assert(a&&(creating||a.version===b.version),stale,409);
          const q=s.requests.find(r=>r.accountId===a.id);
          if(b.action==='delete-account'){
            assert(!q,'먼저 연결된 신청 내역을 정리해 주세요.',409);
            s.accounts=s.accounts.filter(i=>i.id!==a.id);
            break;
          }
          if(creating||b.action==='edit-account'){
            assert(genderSet(b.gender),'학생 성별을 선택해 주세요.');
            assert(!q?.assigned||allowed(b.gender,q.assigned),'확정 좌석이 새 성별의 구역과 맞지 않습니다. 먼저 확정을 취소해 주세요.');
            if(q&&a.gender!==b.gender)q.version++;
            a.gender=b.gender;
            if(b.limit!==null){
              checkSeats();
              assert(Array.isArray(b.limit)&&b.limit.length&&new Set(b.limit).size===b.limit.length&&
                b.limit.every(n=>allowed(a.gender,n)&&(s.seats[n-1]==='open'||a.limit?.includes(n))),'해당 학생이 이용할 수 있는 공개 좌석을 선택해 주세요.',409);
            }
            a.limit=b.limit;
            a.name=clean(b.name);
            if(q&&q.name!==a.name){q.name=a.name;q.version++;}
          }
          if(creating||b.action==='reset-pin'){
            assert(genderSet(a.gender),'학생 정보에서 성별을 먼저 설정해 주세요.');
            const {username,secret}=issue(a);
            delete a.sms;
            a.username=username;a.secret=secret;a.active=true;
          }
          if(b.action==='set-active'){
            assert(a.username&&typeof b.active==='boolean','계정 발급이 필요합니다.');
            a.active=b.active;
          }
          a.version++;
          if(creating)s.accounts.unshift(a);
          break;
        }
        case 'assign':
        case 'release':
        case 'delete': {
          const q=s.requests.find(q=>q.id===b.id);
          assert(q && q.version===b.version,stale,409);
          if (b.action==='delete') {
            assert(!q.assigned,'확정을 취소한 후 삭제해 주세요.');
            s.requests=s.requests.filter(i=>i.id!==q.id);
            break;
          }
          checkSeats();
          if(b.action==='assign') {
            const account=s.accounts.find(a=>a.id===q.accountId);
            assert(account&&allowed(account.gender,b.seat),'해당 학생이 이용할 수 없는 구역입니다.',409);
            assert(valid(b.seat)&&s.seats[b.seat-1]!=='used','이미 사용 중인 좌석입니다. 다른 좌석을 골라 주세요.',409);
          } else assert(q.assigned,'확정된 좌석이 없습니다.',409);
          if(q.assigned) s.seats[q.assigned-1]='vacant';
          q.assigned=b.action==='assign'?b.seat:null;
          if(q.assigned) s.seats[b.seat-1]='used';
          q.version++;
          s.seatsRev++;
          break;
        }
        default: assert(false,'지원하지 않는 요청입니다.');
      }
    }
    s.rev++;
    return s;
  }
  return {layouts,nums,zone,allowed,isOpen,genderSet,genderText,init,migrate,credentials,view,apply,stateNames,same};
})();
if(typeof module!=='undefined') module.exports=Seats;
