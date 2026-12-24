/* Search: shared by the inbox and the review screen */
const SX=[
{num:482,t:'Retry webhook deliveries with backoff',who:'Mina Okafor',ini:'MO',repo:'acme/relay',package:['@acme/delivery','@acme/config'],status:'Needs your review',checks:'Failing',file:['src/delivery/retry.ts','src/delivery/worker.ts','test/retry.test.ts','src/config/limits.ts']},
{num:479,t:'Stop duplicate sends when two workers wake together',who:'Tomás Rey',ini:'TR',repo:'acme/relay',package:['@acme/queue','@acme/delivery'],status:'Needs your review',checks:'Passing',file:['src/queue/claim.ts','test/claim.test.ts']},
{num:1207,t:'Rotate signing keys without a restart',who:'Priya Nair',ini:'PN',repo:'acme/gateway',package:['@acme/auth'],status:'Needs your review',checks:'Passing',file:['src/auth/keys.go','src/auth/verify.go','src/auth/keys_test.go']},
{num:865,t:'Show delivery history on the endpoint page',who:'Jonas Lind',ini:'JL',repo:'acme/console',package:['@acme/console','@acme/delivery'],status:'Needs your review',checks:'Passing',file:['app/endpoints/History.tsx','app/endpoints/page.tsx','app/api/history.ts']},
{num:310,t:'Document retry limits and the dead letter queue',who:'Aiko Mori',ini:'AM',repo:'acme/docs',package:['@acme/docs'],status:'Needs your review',checks:'Passing',file:['guides/retries.mdx','reference/limits.mdx']},
{num:471,t:'Reject payloads over 256 KB before queueing',who:'Mina Okafor',ini:'MO',repo:'acme/relay',package:['@acme/intake','@acme/delivery'],status:'Waiting on author',checks:'Passing',file:['src/intake/limit.ts','test/limit.test.ts']},
{num:1198,t:'Shorten session tokens to one hour',who:'Priya Nair',ini:'PN',repo:'acme/gateway',package:['@acme/auth'],status:'Waiting on author',checks:'Passing',file:['src/auth/session.go','src/auth/session_test.go']},
{num:858,t:'Fix time zones in the usage chart',who:'Jonas Lind',ini:'JL',repo:'acme/console',package:['@acme/console'],status:'Done',checks:'Passing',file:['app/usage/chart.tsx']}];
const SXCODE=[[482,'src/delivery/retry.ts',12,'export async function retry(delivery: Delivery) {'],[482,'src/delivery/retry.ts',15,"return deadLetter(delivery, 'attempts_exhausted');"],[482,'src/delivery/retry.ts',21,'export function nextDelay(attempt: number): number {'],[482,'src/delivery/worker.ts',34,'await retry(delivery);'],[482,'src/config/limits.ts',3,'export const MAX_DELAY = 60_000;']];
const SXTALK=[[482,'Tomás Rey','Who finds out when something lands in the dead letter queue?','src/delivery/retry.ts',15],[310,'Aiko Mori','Is the retry table still right after #482?'],[479,'Tomás Rey','Good catch, I moved the lock inside the transaction.']];
const SXKEYS=[['package','Packages the change touches'],['author','Who opened the pull request'],['repo','Repository'],['file','Path of a changed file'],['status','Where the review stands'],['checks','Passing or failing']];
const sxVals=(p,k)=>k==='author'?[p.who]:[].concat(p[k]);
const sxFilter=(p,chips)=>SXKEYS.every(([k])=>{const w=chips.filter(c=>c.k===k);return!w.length||w.some(c=>sxVals(p,k).includes(c.v));});
const sxText=(p,q)=>{const h=(SXCODE.concat(SXTALK).filter(x=>x[0]===p.num).map(x=>x[3]+' '+x[2]).join(' ')+' '+p.t+' '+p.who+' '+p.repo+' #'+p.num+' '+p.file.join(' ')+' '+p.package.join(' ')).toLowerCase();return q.toLowerCase().split(/\s+/).filter(Boolean).every(w=>h.includes(w));};
const sxPRs=f=>SX.filter(p=>sxFilter(p,f.chips)&&sxText(p,f.q));
const sxMark=(t,q)=>{const i=q?t.toLowerCase().indexOf(q.toLowerCase()):-1;return i<0?[{t,c:'inherit',b:'transparent'}]:[{t:t.slice(0,i),c:'inherit',b:'transparent'},{t:t.slice(i,i+q.length),c:'@@hlink',b:'@@hl'},{t:t.slice(i+q.length),c:'inherit',b:'transparent'}].filter(s=>s.t);};
const SX0={open:false,q:'',chips:[],sel:0};
const SXTAG=new RegExp('(^|\\s)@('+SXKEYS.map(k=>k[0]).join('|')+')(?:[:\\s]\\s*(.*))?$','i');
/* One list, one step at a time:
   "@"         lists the filters
   "@package"  lists the packages, and Enter adds the highlighted one as a filter
   then        the list is the matching pull requests. Enter or a click opens the highlighted one, Cmd+Enter filters the inbox.
   c: the component. now: the inbox filter in use. apply(filter): filters the inbox. inbox: link to the inbox from another screen. jump(file,line): opens code on this screen. */
function sxView(c,{jump,apply,inbox,now}){
const S=c.state.sx,set=o=>c.setState(s=>({sx:{...s.sx,sel:0,...o}})),tag=S.q.match(SXTAG),part=tag?null:S.q.match(/(^|\s)@(\S*)$/),key=tag&&tag[2].toLowerCase(),want=(tag&&tag[3]||'').trim();
const text=(tag?S.q.slice(0,tag.index):part?S.q.slice(0,part.index):S.q).trim(),pre=text?text+' ':'',drop=x=>S.chips.filter(y=>y!==x),many=n=>n===1?'1 pull request':n+' pull requests';
const all=sxPRs({chips:S.chips,q:text});
let list=null,keys=null,picks=null;
if(key){const n={};sxPRs({chips:S.chips.filter(x=>x.k!==key),q:text}).forEach(p=>sxVals(p,key).forEach(v=>(n[v]=n[v]||[]).push(p)));
list=picks=Object.entries(n).filter(([v])=>v.toLowerCase().includes(want.toLowerCase())&&!S.chips.some(x=>x.k===key&&x.v===v)).sort((a,b)=>b[1].length-a[1].length||a[0].localeCompare(b[0])).map(([v,ps])=>({segs:sxMark(v,want),right:many(ps.length),av:key==='author'?AV[ps[0].ini]:null,go:()=>set({chips:[...S.chips,{k:key,v}],q:pre})}));}
else if(part||(!text&&!S.chips.length)){list=keys=SXKEYS.filter(([k])=>k.startsWith((part?part[2]:'').toLowerCase())).map(([k,d])=>({k:'@'+k,d,go:()=>set({q:pre+'@'+k})}));}
const prs=list?[]:all.map(p=>{const tl=text.toLowerCase(),hit=tl&&!p.t.toLowerCase().includes(tl),code=hit&&SXCODE.find(x=>x[0]===p.num&&x[3].toLowerCase().includes(tl)),talk=hit&&!code&&SXTALK.find(x=>x[0]===p.num&&x[2].toLowerCase().includes(tl)),to=code?[code[1],code[2]]:talk&&talk[3]?[talk[3],talk[4]]:null;
return{segs:sxMark(p.t,text),av:AV[p.ini],sub:p.repo+' #'+p.num+' by '+p.who,status:p.status,found:code?sxMark(code[3],text):talk?sxMark(talk[2],text):null,where:code?code[1].split('/').pop()+':'+code[2]:talk?talk[1]:'',font:code?"400 12px/1.5 'Geist Mono', monospace":'inherit',go:jump&&p.num===482?e=>{e&&e.preventDefault&&e.preventDefault();set({open:false});if(to)jump(to[0],to[1]);}:undefined};});
const flat=list||prs,sel=Math.max(0,Math.min(S.sel,flat.length-1));
flat.forEach((r,i)=>{r.bg=i===sel?'@@line':'transparent';r.ref=i===sel?c.sxRef:undefined;r.over=()=>{if(c.state.sx.sel!==i)c.setState(s=>({sx:{...s.sx,sel:i}}));};});
const done=()=>{if(!prs.length)return;if(apply){apply({chips:S.chips,q:text});set({open:false});}else if(c.sxGo)c.sxGo.click();};
return{open:S.open,show:()=>set({...SX0,...(now||{chips:apply?[]:S.chips}),open:true}),close:()=>set({open:false}),
chips:S.chips.map(x=>({k:'@'+x.k,v:x.v,edit:()=>set({chips:drop(x),q:pre+'@'+x.k}),drop:()=>set({chips:drop(x)})})),q:S.q,ink:key||part?'@@blue':'@@ink',hint:S.chips.length?'Add another @filter, or search text':'Search pull requests, or type @ to filter',
keys:keys&&keys.length?keys:null,picks:picks&&picks.length?picks:null,pickHead:{author:'Authors',package:'Packages',repo:'Repositories',file:'Changed files',status:'Status',checks:'Checks'}[key],prs,head:prs.length?many(prs.length):'',
none:list?(list.length?'':key?'Nothing matches “'+want+'”.':'There is no filter with that name.'):prs.length?'':'No pull requests match. Remove a filter or try other words.',
choosing:flat.length>0,enter:key?'add filter':list?'choose':'open',apply:apply&&prs.length?done:null,inbox:inbox&&prs.length?inbox:null,
onQ:e=>set({q:e.target.value}),
onKey:e=>{const k=e.key;if((k==='ArrowDown'||k==='ArrowUp')&&flat.length){e.preventDefault();set({sel:(sel+(k==='ArrowDown'?1:-1)+flat.length)%flat.length});}
else if(k==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();if(!list)done();}
else if(k==='Enter'||(k==='Tab'&&!e.shiftKey&&list&&list.length)){e.preventDefault();if(flat.length&&c.sxEl)c.sxEl.click();}
else if(k==='Escape'){e.preventDefault();set(key||part?{q:pre}:{open:false});}
else if(k==='Backspace'&&!S.q)set({chips:S.chips.slice(0,-1)});}};
}
