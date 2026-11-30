const KEY='animlab_v1',$=s=>document.querySelector(s);
let S={n:0,projects:[]};try{const x=JSON.parse(localStorage.getItem(KEY));if(x&&x.projects)S=x}catch(e){}
let REF=null;const ind=t=>{const e=$('#sync');if(e)e.textContent=t};
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(S))}catch(e){}if(REF)REF.set({json:JSON.stringify(S)}).catch(()=>ind('sync failed · you may have view-only access'))};
const esc=t=>String(t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const SEC=[{k:'script',n:'Script',who:['D'],w:.2},{k:'storyboard',n:'Storyboard',who:['D','V'],w:.2},{k:'scenes',n:'Scenes',who:['V'],w:.4},{k:'edit',n:'Edit',who:['P'],w:.2}];
const ROLE={D:'script · storyboard',V:'scenes · storyboard',P:'edit'};
const ST=['In progress','Mostly done','Final'];
let cur=null,clock='',OP={};
const now=()=>clock?new Date(clock):new Date();
const fmt=d=>d.toLocaleDateString(undefined,{day:'numeric',month:'short'});
const day=(p,n)=>{const d=new Date(p.start+'T00:00:00');d.setDate(d.getDate()+n);return d};
const due=(p,s)=>day(p,s.off+s.len);
const award=(sub,d)=>{const h=(sub-d)/36e5;return h<=-24?7:h<=0?5:h<=7?3:-2};
const P=()=>S.projects.find(x=>x.id===cur);
const sec=(k)=>P().sectors.find(s=>s.k===k);
function scores(){const o={D:0,P:0,V:0};S.projects.forEach(p=>p.sectors.forEach(s=>{if(s.aw)for(const w in s.aw)o[w]+=s.aw[w]}));return o}
function board(){const sc=scores(),m=Math.max(...Object.values(sc));
$('#board').innerHTML=['D','P','V'].map(k=>{const g=sc[k]===m&&m>0;return `<div class="who ${g?'goat':''}"><b>${k}</b><span>${sc[k]} goals</span><em>${ROLE[k]}</em>${g?'<i>GOAT</i>':''}</div>`}).join('')}
function plan(N){let L=SEC.map(s=>Math.max(1,Math.floor(N*s.w)));L[2]+=N-L.reduce((a,b)=>a+b,0);return L}
function create(){const t=$('#nt').value.trim(),N=Math.max(4,parseInt($('#nd').value)||30),st=$('#ns').value;
if(!t){$('#nt').focus();return}
const L=plan(N);let off=0;const sectors=SEC.map((s,i)=>{const o={k:s.k,n:s.n,who:s.who,off,len:L[i],status:0,todos:{}};off+=L[i];return o});
S.n++;S.projects.push({id:Date.now(),no:S.n,title:t,days:N,start:st,sectors});save();render()}
const pct=p=>Math.round(p.sectors.reduce((a,s)=>a+s.status,0)/(p.sectors.length*2)*100);
function list(){const t=new Date().toISOString().slice(0,10);
$('#app').innerHTML=`<div class="new"><div><label>Video title</label><input id="nt" placeholder="e.g. The Last Frame" maxlength="80"></div>
<div><label>Days to finish</label><input id="nd" type="number" min="4" value="30"></div>
<div><label>Start date</label><input id="ns" type="date" value="${t}"></div>
<button class="go" onclick="create()">Start project</button></div>`+
(S.projects.length?`<div class="grid">${S.projects.map(p=>`<div class="proj" tabindex="0" onclick="openP(${p.id})" onkeydown="if(event.key==='Enter')openP(${p.id})">
<div class="no">Project ${p.no}</div><h2>${esc(p.title)}</h2><div class="mu">${p.days} days · ${fmt(day(p,0))} to ${fmt(day(p,p.days-1))}</div>
<div class="bar"><i style="width:${pct(p)}%"></i></div><div class="mu">${pct(p)}% complete · ${p.sectors.filter(s=>s.aw).length}/4 sectors accepted</div></div>`).join('')}</div>`:
`<div class="empty">No experiments running. Name your first video above and start Project 1.</div>`)}
function openP(id){cur=id;render()}
function card(p,s){const dl=due(p,s);
let days='';for(let i=0;i<s.len;i++){const k=s.k+'-'+i,td=s.todos[i]||[],dn=td.filter(x=>x.d).length;
days+=`<details ${OP[k]?'open':''} ontoggle="OP['${k}']=this.open"><summary><span>Day ${s.off+i+1} · ${fmt(day(p,s.off+i))}</span><span class="mu">${dn}/${td.length}</span></summary>
${td.map((x,j)=>`<div class="t ${x.d?'d':''}"><input type="checkbox" ${x.d?'checked':''} onchange="tog('${s.k}',${i},${j})" aria-label="done"><span>${esc(x.t)}</span><button onclick="del('${s.k}',${i},${j})" aria-label="remove">×</button></div>`).join('')}
<div class="add"><input id="in-${k}" placeholder="Add a task" maxlength="100" onkeydown="if(event.key==='Enter')add('${s.k}',${i})"><button onclick="add('${s.k}',${i})">Add</button></div></details>`}
const ap=['D','P','V'].filter(w=>!s.who.includes(w)),pp=(s.pts>0?'+':'')+s.pts;
const sub=!s.sub?`<button class="go" onclick="submit('${s.k}')">Submit work</button>`:s.aw?`<span class="stamp ${s.pts>0?'pos':'neg'}">ACCEPTED ${'★'.repeat(ap.length)} ${pp} goals each</span><button class="link" onclick="undo('${s.k}')">undo</button>`:`<span class="stamp wait">AWAITING ★ ${ap.filter(w=>s.ok&&s.ok[w]).length}/${ap.length}</span> <span class="mu">${pp} goals each once every star is given</span><div class="ap">${ap.map(w=>`<button class="st ${s.ok&&s.ok[w]?'on':''}" onclick="acc('${s.k}','${w}')">${s.ok&&s.ok[w]?'★':'☆'} ${w}</button>`).join('')}<button onclick="rej('${s.k}')">Request changes</button><button class="link" onclick="undo('${s.k}')">withdraw</button></div>`;
return `<section class="card s${s.status}"><h3>${s.n}<small>${s.who.join(' + ')}</small></h3>
<div class="mu">Days ${s.off+1}–${s.off+s.len} · due ${fmt(new Date(dl-1))} midnight</div>
<div class="seg">${ST.map((t,i)=>`<button class="b${i} ${s.status===i?'on':''}" onclick="setSt('${s.k}',${i})">${i+1}. ${t}</button>`).join('')}</div>
${days}<div class="sub">${sub}</div></section>`}
function proj(){const p=P();
$('#app').innerHTML=`<div class="top"><div><button onclick="cur=null;render()">← All projects</button></div><button onclick="rm()" class="mu">Delete project</button></div>
<div class="top"><h2><span>Project ${p.no} · ${p.days} days · ${fmt(day(p,0))} to ${fmt(day(p,p.days-1))}</span>${esc(p.title)}</h2><div class="mu">${pct(p)}% complete</div></div>
<div class="bar"><i style="width:${pct(p)}%"></i></div>
<div class="clock">Lab clock (to test deadlines): <input type="datetime-local" value="${clock}" onchange="clock=this.value;proj()"> ${clock?'<button onclick="clock=\'\';proj()">Use real time</button>':'using real time'}</div>
<div class="cards">${p.sectors.map(s=>card(p,s)).join('')}</div>`}
function render(){board();cur?proj():list()}
function setSt(k,i){sec(k).status=i;save();proj()}
function tag(k){return k}
function add(k,i){const el=$('#in-'+k+'-'+i),v=el.value.trim();if(!v)return;const s=sec(k);(s.todos[i]=s.todos[i]||[]).push({t:v,d:false});OP[k+'-'+i]=true;save();proj();$('#in-'+k+'-'+i).focus()}
function tog(k,i,j){const x=sec(k).todos[i][j];x.d=!x.d;save();proj()}
function del(k,i,j){sec(k).todos[i].splice(j,1);save();proj()}
function submit(k){const p=P(),s=sec(k);s.sub=now().toISOString();s.pts=award(now(),due(p,s));s.ok={};s.aw=null;s.status=2;save();render()}
function acc(k,w){const s=sec(k);s.ok=s.ok||{};s.ok[w]=!s.ok[w];const ap=['D','P','V'].filter(x=>!s.who.includes(x));if(ap.every(x=>s.ok[x])){s.aw={};s.who.forEach(x=>s.aw[x]=s.pts)}else s.aw=null;save();render()}
function rej(k){const s=sec(k);s.sub=null;s.pts=null;s.ok=null;s.aw=null;s.status=1;save();render()}
function undo(k){const s=sec(k);s.sub=null;s.pts=null;s.ok=null;s.aw=null;save();render()}
function rm(){if(confirm('Delete this project and its goals?')){S.projects=S.projects.filter(x=>x.id!==cur);cur=null;save();render()}}
render();
(async()=>{try{const db=await claude.use('db');if(!db)return;REF=db.doc('lab/state');let first=true;
REF.onSnapshot(sn=>{const d=sn.exists&&sn.data();
if(d&&d.json){try{const x=JSON.parse(d.json);if(x&&x.projects&&d.json!==JSON.stringify(S)){S=x;if(cur&&!S.projects.find(p=>p.id===cur))cur=null;const a=document.activeElement;if(!(a&&a.tagName==='INPUT'&&a.type!=='checkbox'&&a.value))render()}ind('LIVE · shared with everyone who has the link')}catch(e){}}
else{if(first&&S.projects.length)REF.set({json:JSON.stringify(S)}).catch(()=>{});ind('LIVE · shared with everyone who has the link')}
first=false},()=>ind('offline · saving on this device only'))}catch(e){}})();
