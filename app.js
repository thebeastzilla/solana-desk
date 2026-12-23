const $ = id => document.getElementById(id);
const key = 'solana-desk-v1';
let s;
try { s = JSON.parse(localStorage.getItem(key)); } catch {}
s ||= {cash:100, positions:[], closed:[], seen:{}, events:[], candidates:[]};
let running=false, busy=false, lastGeo=0, lastScan=0, lastWatch=0;
const sleep=n=>new Promise(r=>setTimeout(r,n));
const usd=n=>Number(n).toFixed(2)+' $';
const pct=n=>Number.isFinite(n)?(n*100).toFixed(1)+'%':'—';
function log(m){s.events.unshift(new Date().toLocaleString('ro-RO')+' · '+m);s.events=s.events.slice(0,100)}
function save(){try{localStorage.setItem(key,JSON.stringify(s))}catch{}render()}
function table(id,heads,rows){
 const root=$(id);root.replaceChildren();
 if(!rows.length){root.textContent='Nimic momentan.';return}
 const t=document.createElement('table'),h=t.createTHead().insertRow();
 heads.forEach(v=>{const c=document.createElement('th');c.textContent=v;h.append(c)});
 const b=t.createTBody();rows.forEach(row=>{const r=b.insertRow();row.forEach(v=>r.insertCell().textContent=v)});root.append(t)
}
function render(){
 $('cash').textContent=usd(s.cash);$('count').textContent=s.positions.length+' / 2';
 $('equity').textContent=usd(s.cash+s.positions.reduce((a,p)=>a+p.tokens*(p.mark||p.entry),0));
 table('positions',['Monedă','Intrare $','Cost','Motiv intrare'],s.positions.map(p=>[p.name,Number(p.entry).toPrecision(5),usd(p.cost),p.why||'Second Wind']));
 table('closed',['Monedă','Ieșire','Rezultat'],s.closed.slice(0,100).map(p=>[p.name,p.reason,usd(p.pnl)]));
 table('candidates',['Pereche','Decizie','Explicație'],s.candidates.map(p=>[p.name,p.decision||(p.signal?'Semnal':'Respins'),p.reason||'Scanare anterioară']));
 const fmtPrice=v=>Number.isFinite(Number(v))&&Number(v)>0?Number(v).toPrecision(6)+' $':'—';
 const fmtTime=v=>v?new Date(v).toLocaleString('ro-RO'):'—';
 const trades=[
  ...s.positions.map(p=>[p.name,'Deschisă',fmtTime(p.opened),fmtPrice(p.entry),fmtPrice(p.stop||p.entry*.6),fmtTime(null),'—','—']),
  ...s.closed.slice(0,100).map(p=>[p.name,p.reason||'Închisă',fmtTime(p.opened),fmtPrice(p.entry),fmtPrice(p.stop||p.entry*.6),fmtTime(p.closedAt||p.time),fmtPrice(p.exit),usd(p.pnl)])
 ];
 table('tradebox',['Monedă','Stare / ieșire','Cumpărat virtual','Preț intrare','Stop virtual','Vândut virtual','Preț ieșire','Profit / pierdere'],trades);
 $('events').replaceChildren(...s.events.map(v=>{const l=document.createElement('li');l.textContent=v;return l}));
}
async function get(u){const r=await fetch(u,{signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('HTTP '+r.status);return r.json()}
async function geo(p){await sleep(Math.max(0,8000-Date.now()+lastGeo));lastGeo=Date.now();return get('https://api.geckoterminal.com/api/v2'+p)}
async function pair(pool){const d=await get('https://api.dexscreener.com/latest/dex/pairs/solana/'+encodeURIComponent(pool));return (d.pairs||[]).find(q=>q.pairAddress===pool&&q.chainId==='solana')}
function evaluateSignal(rows){
 const now=Math.floor(Date.now()/3600000)*3600;
 const c=rows.filter(x=>x[0]+3600<=now).sort((a,b)=>a[0]-b[0]);
 if(c.length<25)return {reason:'Sub 25 lumânări orare închise'};
 const l=c.at(-1),v=c.slice(-25,-1).map(x=>x[5]).sort((a,b)=>a-b);
 const med=(v[11]+v[12])/2,dd=1-l[4]/Math.max(...c.map(x=>x[2]));
 const high=Math.max(...c.slice(-7,-1).map(x=>x[2]));
 const ratio=med>0?l[5]/med:0;
 const detail='Scădere '+pct(dd)+' (cerut 30–60%), volum '+ratio.toFixed(1)+'× (cerut 2×), '+(l[4]>high?'peste':'sub sau la')+' maximul ultimelor 6 ore';
 const ok=dd>=.3&&dd<=.6&&l[4]>high&&med>0&&ratio>=2;
 return {time:ok?l[0]:null,reason:detail}
}
async function watch(){
 for(const p of [...s.positions]){
  try{
   const q=await pair(p.pool),v=Number(q?.priceUsd),liq=Number(q?.liquidity?.usd);
   if(!(v>0&&liq>0)||q.baseToken?.address!==p.mint){log('Date lipsă '+p.name);continue}
   p.mark=v;p.high=Math.max(p.high,v);
   const reason=v<=p.entry*.6?'-40%':liq<=p.liq*.7?'Lichiditate -30%':v>=p.entry*1.5?'+50%':v<=p.high*.7?'Trailing -30%':Date.now()-p.opened>=172800000?'48 h':null;
   if(reason){const exit=v*.99,proceeds=p.tokens*exit*.98,pnl=proceeds-p.cost;s.cash+=proceeds;s.positions=s.positions.filter(x=>x!==p);s.closed.unshift({...p,pnl,reason,exit,closedAt:new Date().toISOString(),time:new Date().toISOString()});log('IEȘIRE '+p.name+' · '+reason+' · '+usd(pnl))}
  }catch(e){log('Date indisponibile '+p.name+' · '+e.message)}
 }
}
async function scan(){
 const d=await geo('/networks/solana/trending_pools?page=1');
 const items=d.data||[];s.candidates=[];let checked=0;
 for(const x of items){
  if(!running)break;
  const a=x.attributes,pool=a.address,mint=x.relationships?.base_token?.data?.id?.split('_').at(-1);
  const age=Date.now()-Date.parse(a.pool_created_at),liq=Number(a.reserve_in_usd),vol=Number(a.volume_usd?.h24);
  let reason=!pool||!mint?'Identificator lipsă':!(age>=86400000&&age<=2592000000)?'Vârstă în afara 1–30 zile':!(liq>=50000)?'Lichiditate sub 50.000 $':!(vol>=100000)?'Volum 24h sub 100.000 $':null;
  const row={name:a.name,decision:reason?'Respins':'În așteptare',reason:reason||'Așteaptă analiza lumânărilor'};s.candidates.push(row);
  if(reason)continue;
  if(checked>=3){row.reason='Limita de 3 analize aprofundate pe scanare';continue}
  checked++;
  try{
   const o=await geo('/networks/solana/pools/'+encodeURIComponent(pool)+'/ohlcv/hour?limit=170&currency=usd&token=base');
   const sig=evaluateSignal(o.data?.attributes?.ohlcv_list||[]);row.reason=sig.reason;
   if(!sig.time){row.decision='Respins';continue}
   const loss=s.closed.filter(p=>p.time?.startsWith(new Date().toISOString().slice(0,10))).reduce((n,p)=>n+p.pnl,0);
   const block=s.seen[pool]===sig.time?'Semnal deja folosit':s.positions.some(p=>p.mint===mint)?'Poziție deja deschisă':s.positions.length>=2?'Două poziții deja deschise':s.cash<10?'Numerar insuficient':loss<=-10?'Limită zilnică de pierdere':null;
   if(block){row.decision='Blocat';row.reason+=' · '+block;continue}
   const q=await pair(pool),v=Number(q?.priceUsd),liquidity=Number(q?.liquidity?.usd);
   if(!(v>0&&liquidity>=50000)||q.baseToken?.address!==mint){row.decision='Blocat';row.reason+=' · Preț sau lichiditate indisponibilă';continue}
   if(!running){row.decision='Pauză';continue}
   const entry=v*1.01;
   s.positions.push({name:a.name,pool,mint,entry,stop:entry*.6,mark:v,high:entry,liq:liquidity,cost:10,tokens:10*.98/entry,opened:Date.now(),why:sig.reason});
   s.cash-=10;s.seen[pool]=sig.time;row.decision='Ales · virtual';row.reason+=' · Intrare 10 $ virtuali';log('INTRARE '+a.name+' · '+sig.reason);save();
  }catch(e){row.decision='Date lipsă';row.reason=e.message}
 }
 lastScan=Date.now();log('Scanare: '+items.length+' perechi, '+checked+' analize aprofundate');
}
async function tick(){
 if(!running||busy)return;busy=true;
 try{
  if(Date.now()-lastWatch>=30000){await watch();lastWatch=Date.now()}
  if(Date.now()-lastScan>=300000){$('status').textContent='Analizează perechile…';await scan()}
  $('status').textContent=running?'Activ · ultima scanare '+new Date(lastScan).toLocaleTimeString('ro-RO'):'În pauză';
 }catch(e){$('status').textContent='Date indisponibile: '+e.message;log('Eroare date '+e.message)}
 finally{busy=false;save()}
}
$('start').onclick=()=>{running=true;lastScan=0;lastWatch=0;tick()};
$('stop').onclick=()=>{running=false;$('status').textContent='În pauză. Pozițiile nu sunt monitorizate.'};
render();running=true;tick();setInterval(tick,10000);


