(function(){
'use strict';
var URL_JSON='./viewx-field-run.json',REFRESH=60000,STALE=25*60000,H=3600000;
var $=function(i){return document.getElementById(i)};
var KST=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
var data=null,fetchedOk=false,lastErr='';
function ts(v){var t=typeof v==='string'||typeof v==='number'?Date.parse(v):NaN;return isFinite(t)?t:null}
function num(v){return typeof v==='number'&&isFinite(v)&&v>=0?v:null}
function fmtN(v){return v==null?'-':Math.round(v).toLocaleString('ko-KR')}
function fmtT(t){return t==null?'-':KST.format(new Date(t))+' KST'}
function dur(ms){if(ms==null)return '-';ms=Math.max(0,ms);var s=Math.floor(ms/1000),h=Math.floor(s/3600),m=Math.floor(s%3600/60);s%=60;return h+'시간 '+m+'분 '+s+'초'}
function durS(ms){if(ms==null)return '-';ms=Math.max(0,ms);var h=Math.floor(ms/H),m=Math.floor(ms%H/60000);return h+'시간 '+m+'분'}
function msFmt(ms){if(ms==null)return '-';return ms<1000?Math.round(ms)+' ms':(ms/1000).toFixed(1)+' 초 ('+fmtN(ms)+' ms)'}
function clean(s,n){if(typeof s!=='string')return '';s=s.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,'[이메일 제외]').replace(/\+?\d[\d\s().-]{8,}\d/g,'[번호 제외]');return s.trim().slice(0,n||160)}
function safeUrl(s){if(typeof s!=='string')return null;try{var u=new URL(s.trim());if(u.protocol!=='https:'||u.username||u.password||!u.hostname)return null;return u}catch(e){return null}}
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
function mcOf(d){var h=d&&d.health&&typeof d.health==='object'?num(d.health.missedCycles):null;return h!=null?h:num(d&&d.missedCycles)}
function metricsOf(s){if(!s||typeof s!=='object')return null;var m=s.metrics&&typeof s.metrics==='object'?s.metrics:s;return m}
function valid(d){return d&&typeof d==='object'&&d.kind==='leadmesh-viewx-field-run'&&d.version===1&&['running','dawn_done','complete','degraded'].indexOf(d.status)>=0}
function stat(label,val,sub,cls){var d=el('div','stat'+(cls?' '+cls:''));d.appendChild(el('b',null,val));d.appendChild(el('span',null,label));if(sub)d.appendChild(el('em',null,sub));return d}
function phaseCard(title,start,end,now,snap,status,isDawn){
  var c=el('div','phase'),sch=(start!=null&&end!=null)?end-start:null;
  c.appendChild(el('h3',null,title));
  var el0=start==null?null:Math.max(0,Math.min(now,end==null?now:end)-start);
  var pct=(sch&&el0!=null)?Math.min(100,Math.round(el0/sch*100)):0;
  var b=el('div','bar');b.setAttribute('aria-hidden','true');var i=el('i');i.style.width=pct+'%';b.appendChild(i);c.appendChild(b);
  if(isDawn)c.appendChild(el('p',null,'시작 시각부터 계획한 구간입니다. 도구가 배치로 시작한 것이며 5시간 끊김 없는 브라우징이 아닙니다.'));
  c.appendChild(el('p',null,'계획: '+fmtT(start)+' → '+fmtT(end)+' ('+durS(sch)+')'));
  c.appendChild(el('p',null,'실제 경과: '+durS(el0)+' / '+durS(sch)+' ('+pct+'%)'));
  var done=false,label,bad=(snap&&snap.met===false)||mcOf(data)>0;
  if(isDawn){done=end!=null&&now>=end&&(status==='dawn_done'||status==='complete')}
  else done=end!=null&&now>=end&&status==='complete';
  if(done&&bad){done=false;label='일부 구간 수집 누락 · 완료로 보지 않음'}
  else if(done)label='완료 (서버 상태와 종료 시각 모두 확인)';
  else if(end!=null&&now>=end)label='예정 시각 지남 · 서버 완료 보고 대기 중 (완료로 보지 않음)';
  else label='진행 중 · 미완료';
  c.appendChild(el('p',null,'판정: '+label));
  var m=metricsOf(snap);
  if(m){var at=snap&&snap.at?ts(snap.at):null;var bi=snap&&snap.byOrigin&&snap.byOrigin.inbox&&typeof snap.byOrigin.inbox==='object'?snap.byOrigin.inbox:null;var ver=bi?'검증 신규 유효 신호 '+fmtN(num(bi.newSignals))+' · 검증 신규 기업 '+fmtN(num(bi.newCompanies)):'검증 수치 확인 불가(inbox 집계 없음)';c.appendChild(el('p',null,'스냅샷'+(at?' ('+fmtT(at)+')':'')+': 사이클 '+fmtN(num(m.cycles))+' · URL '+fmtN(num(m.urls))+' · '+ver))}
  else c.appendChild(el('p',null,'스냅샷: 아직 없음'));
  return c}
function render(){
  var now=Date.now(),d=data;
  $('nowKst').textContent=fmtT(now);
  if(!d){return}
  var start=ts(d.startAt),dawnEnd=ts(d.dawnEndAt),end=ts(d.endAt),upd=ts(d.updatedAt),lc=ts(d.lastCycleAt);
  var age=upd==null?null:now-upd,terminal=d.status==='complete'&&end!=null&&now>=end;
  var stale=!terminal&&(age==null||age>STALE);
  var b=$('statusBadge'),txt,cls='badge',det='';
  if(stale){txt='하트비트 끊김 (오래됨)';cls+=' bad';det='마지막 갱신이 '+(age==null?'알 수 없음':durS(age)+' 전')+'입니다. '+(STALE/60000)+'분 넘게 갱신이 없으면 수집이 멈췄을 수 있습니다.'}
  else if(d.status==='degraded'){txt='일부 저하';cls+=' warn';det='수집은 계속되지만 일부 요청이 실패하고 있습니다.'}
  else if(d.status==='running'){txt='수집 중';det='24시간 수집이 진행 중입니다. 아직 완료되지 않았습니다.'}
  else if(d.status==='dawn_done'){txt='새벽 구간만 끝남';cls+=' warn';det='새벽 5시간 구간이 끝났고 24시간 구간은 아직 진행 중입니다.'}
  else if(terminal&&mcOf(d)>0){txt='일부 구간 수집 누락';cls+=' warn';det='종료됐지만 놓친 사이클이 있어 완전 완료로 표시하지 않습니다.'}
  else if(terminal){txt='24시간 수집 완료';det='서버 완료 보고와 종료 시각을 모두 확인했습니다.'}
  else{txt='완료 보고 대기';cls+=' warn';det='서버는 완료라고 보고했지만 종료 예정 시각이 아직 지나지 않아 완료로 표시하지 않습니다.'}
  if(mcOf(d)>0)det+=' 놓친 사이클 '+fmtN(mcOf(d))+'회.';b.className=cls;b.textContent=txt;$('statusDetail').textContent=det;
  var upEnd=terminal?end:now;
  $('uptime').textContent=start==null?'-':dur(upEnd-start)+(terminal?' (종료)':'');
  $('updated').textContent=fmtT(upd)+(age!=null?' ('+durS(age)+' 전)':'');
  $('lastCycle').textContent=lc==null?'아직 없음':fmtT(lc);
  var ph=$('phases');ph.textContent='';
  ph.appendChild(phaseCard('새벽 5시간 구간',start,dawnEnd,now,d.dawn,d.status,true));
  ph.appendChild(phaseCard('24시간 전체',start,end,now,d.day,d.status,false));
  var m=d.metrics||{},net=num(m.networkMs),el0=start==null?null:Math.max(0,upEnd-start);
  var ns=$('netStats');ns.textContent='';
  ns.appendChild(stat('경과 시간(시계 기준)',durS(el0),el0==null?null:fmtN(el0)+' ms'));
  ns.appendChild(stat('요청 처리 시간 합계(동시에 처리한 요청 포함)',msFmt(net),'경과 시간과 별개 값입니다. 동시 요청이 겹쳐 합산되어 경과 시간보다 커질 수 있어 대기·비율은 계산하지 않습니다.','alt'));
  var bl=d.baseline||{},bt=num(bl.total),bs=num(bl.signals);
  var inb=d.origins&&d.origins.inbox&&typeof d.origins.inbox==='object'?d.origins.inbox:null;
  var vm=inb||{},nc=num(vm.newCompanies),nsg=num(vm.newSignals),unk=inb?null:'확인 불가 (inbox 집계 없음)';
  var s=$('stats');s.textContent='';
  s.appendChild(stat('기준선 기업 수',fmtN(bt),null));
  s.appendChild(stat('기준선 신호 수',fmtN(bs),null));
  s.appendChild(stat('검증된 신규 기업',fmtN(nc),unk||(bt!=null&&nc!=null?'검증 기준 합계 '+fmtN(bt+nc):null)));
  s.appendChild(stat('검증된 신규 유효 신호',fmtN(nsg),unk||(bs!=null&&nsg!=null?'검증 기준 합계 '+fmtN(bs+nsg):null)));
  s.appendChild(stat('검증된 탐색 발견',fmtN(num(vm.discovery)),unk,'alt'));
  s.appendChild(stat('검증된 기존 후보 새 신호 (업그레이드)',fmtN(num(vm.upgrades)),unk||'이미 있던 후보에 새 신호가 붙은 수','alt'));
  s.appendChild(stat('사이클',fmtN(num(m.cycles)),null));
  s.appendChild(stat('확인한 URL',fmtN(num(m.urls)),null));
  s.appendChild(stat('접속 성공',fmtN(num(m.ok)),null));
  s.appendChild(stat('접속 실패',fmtN(num(m.failed)),null,num(m.failed)>0?'bad':''));
  var mc=mcOf(d);if(mc!=null)s.appendChild(stat('놓친 사이클',fmtN(mc),null,mc>0?'bad':''));
  var au=$('autoStat');au.textContent='';
  au.appendChild(stat('자동 단서 포함 전체 (검증 전 혼합)',fmtN(num(m.newSignals)),'신규 기업 '+fmtN(num(m.newCompanies))+' · 탐색 '+fmtN(num(m.discovery))+' · 업그레이드 '+fmtN(num(m.upgrades))+' · 검증된 수치와 합치지 마세요','alt'));
  var rl=$('recent');rl.textContent='';var rec=Array.isArray(d.recent)?d.recent.slice():[];function rk(r){return r&&r.stage==='signal'&&r.pending!==true&&r.origin!=='site'?0:(r&&(r.pending===true||r.origin==='site')?2:1)}
  rec=rec.map(function(r,i){return{r:r,i:i}}).sort(function(x,y){var ka=rk(x.r),kb=rk(y.r);if(ka!==kb)return ka-kb;var a=x.r&&ts(x.r.at),b=y.r&&ts(y.r.at);if(a!=null&&b!=null&&a!==b)return b-a;return x.i-y.i}).map(function(x){return x.r}).slice(0,10);
  var shown=0;rec.forEach(function(r){if(!r||typeof r!=='object')return;var co=clean(r.company,80);if(!co)return;shown++;
    var li=el('li','card');li.appendChild(el('h3',null,co));
    var st=clean(r.signalTitle,200);li.appendChild(el('p',st?null:'hint',st||'신호 제목 없음 (원문·근거는 제안 큐에서 확인)'));
    var tg=el('div','tags');if(r.pending===true||r.origin==='site')tg.appendChild(el('span','tag auto','자동 단서·검증 전'));[r.stage,r.segment].forEach(function(x){x=clean(x,40);if(x)tg.appendChild(el('span','tag',x))});if(tg.childNodes.length)li.appendChild(tg);
    var at=ts(r.at);if(at!=null)li.appendChild(el('p','hint',fmtT(at)));
    var u=safeUrl(r.sourceUrl);if(u){var a=el('a',null,'출처 열기 ('+u.hostname+')');a.href=u.href;a.target='_blank';a.rel='noopener noreferrer nofollow';li.appendChild(a)}
    rl.appendChild(li)});
  $('recentEmpty').hidden=shown>0}
function load(){
  var msg=$('loadMsg');
  fetch(URL_JSON,{method:'GET',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}}).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return r.json()}).then(function(j){
    if(!valid(j))throw new Error('형식이 올바르지 않은 데이터');
    data=j;fetchedOk=true;msg.className='msg';msg.textContent='마지막 확인: '+fmtT(Date.now())+' · 60초마다 자동 갱신';render()
  }).catch(function(e){lastErr=String(e&&e.message||e);msg.className='msg err';msg.textContent=(data?'새로 읽지 못했습니다. 이전 데이터를 표시 중입니다. ':'현황 데이터를 읽지 못했습니다. ')+'('+lastErr+')';if(data)render()})}
load();setInterval(load,REFRESH);setInterval(function(){$('nowKst').textContent=fmtT(Date.now());if(data){var d=data,st=ts(d.startAt),en=ts(d.endAt);var t=d.status==='complete'&&en!=null&&Date.now()>=en;if(!t&&st!=null)$('uptime').textContent=dur(Date.now()-st)}},1000);
document.addEventListener('visibilitychange',function(){if(!document.hidden)load()});
})();
