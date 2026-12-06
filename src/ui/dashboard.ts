export function renderDashboardHtml(initialTitle = 'Edge Pulse'): string {
  const safeTitle = initialTitle
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${safeTitle}</title>
<style>
:root{--bg:#0b101b;--card:#121928;--card2:#182236;--border:#23304a;--text:#e6edf7;--muted:#8a9bb8;--accent:#38bdf8;--ok:#22c55e;--warn:#f59e0b;--bad:#ef4444;--shadow:0 6px 24px rgba(0,0,0,.28)}
[data-theme="light"]{--bg:#f4f7fb;--card:#ffffff;--card2:#eef3f9;--border:#d7e0ec;--text:#0f172a;--muted:#64748b;--accent:#0284c7;--ok:#16a34a;--warn:#d97706;--bad:#dc2626;--shadow:0 4px 16px rgba(15,23,42,.08)}
*{box-sizing:border-box}
body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--text);line-height:1.45;font-size:14px}
.wrap{max-width:1280px;margin:0 auto;padding:18px 16px 48px}
header{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;margin-bottom:18px}
.brand{display:flex;align-items:center;gap:10px}
.logo{width:30px;height:30px;border-radius:8px;background:linear-gradient(135deg,#0ea5e9,#22c55e);display:grid;place-items:center;color:#fff;font-weight:800;font-size:15px}
h1{font-size:19px;margin:0;letter-spacing:-.02em}
.pill,.btn,.kpi,.inp,.card,.tbl-wrap,.panel,.tab,.badge,.empty{border:1px solid var(--border)}
.pill,.btn,.kpi,.inp,.card,.tbl-wrap,.panel,.empty{background:var(--card)}
.cbox,.field input,.field select,.msg,.badge{background:var(--card2);border:1px solid var(--border)}
.pill{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;font-size:12px;color:var(--muted)}
.dot{width:8px;height:8px;border-radius:50%;background:var(--ok);display:inline-block}
.dot.off{background:var(--bad)}.dot.wait{background:var(--warn)}
.controls{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
button,input,select,textarea{font:inherit;color:inherit}
.btn{padding:6px 11px;border-radius:8px;cursor:pointer;font-size:13px;transition:.15s}
.btn:hover{border-color:var(--accent)}
.btn.pri{background:var(--accent);color:#fff;border-color:transparent;font-weight:600}
.btn.danger{border-color:var(--bad);color:var(--bad)}
.btn.sm{padding:4px 8px;font-size:12px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:12px;margin-bottom:16px}
.kpi{border-radius:12px;padding:12px 14px;box-shadow:var(--shadow)}
.lbl,.sub{font-size:12px;color:var(--muted)}
.lbl{margin-bottom:4px}.sub{margin-top:2px}
.val{font-size:20px;font-weight:700;letter-spacing:-.02em}
.toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;margin-bottom:14px}
.tabs{display:flex;flex-wrap:wrap;gap:6px}
.tab{background:transparent;padding:4px 10px;border-radius:999px;cursor:pointer;font-size:12px;color:var(--muted)}
.tab.on{background:var(--accent);border-color:transparent;color:#fff;font-weight:600}
.inp{border-radius:8px;padding:6px 10px;font-size:13px;min-width:180px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:14px}
.card{border-radius:14px;padding:14px;box-shadow:var(--shadow);cursor:pointer;transition:transform .12s,border-color .15s}
.card:hover{transform:translateY(-2px);border-color:var(--accent)}
.ctop{display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:10px}
.cname{font-weight:700;font-size:15px;display:flex;align-items:center;gap:7px}
.badge{font-size:11px;padding:2px 6px;border-radius:6px;color:var(--muted)}
.badge.bad{border-color:var(--bad);color:var(--bad)}
.ubars{display:flex;gap:2px;height:18px;align-items:flex-end;margin:6px 0}
.ub{flex:1;min-width:3px;height:100%;border-radius:2px;background:var(--ok)}.ub.dn{background:var(--bad)}.ub.na{background:var(--border);opacity:.4}
.sec-h{font-size:14px;font-weight:700;margin:18px 0 10px;display:flex;justify-content:space-between;align-items:center;color:var(--muted)}
.bars{display:grid;gap:7px;margin-bottom:10px}
.brow{display:grid;grid-template-columns:42px 1fr 56px;align-items:center;gap:8px;font-size:12px}
.track{height:7px;background:var(--card2);border-radius:999px;overflow:hidden}
.fill{height:100%;border-radius:999px;transition:width .25s}
.meta{display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;font-size:12px;color:var(--muted);padding-top:8px;border-top:1px solid var(--border)}
.spark{width:100%;height:34px;display:block;margin:6px 0 4px}
.tbl-wrap{overflow-x:auto;border-radius:12px}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{padding:10px 12px;text-align:left;border-bottom:1px solid var(--border);white-space:nowrap}
th{color:var(--muted);font-weight:600;font-size:12px}
tr:hover td{background:var(--card2);cursor:pointer}
.empty{text-align:center;padding:42px 16px;border-style:dashed;border-radius:14px;color:var(--muted)}
.modal{position:fixed;inset:0;background:rgba(2,6,14,.72);display:none;align-items:center;justify-content:center;padding:14px;z-index:50}
.modal.open{display:flex}
.panel{border-radius:16px;width:min(860px,100%);max-height:90vh;overflow-y:auto;padding:18px;box-shadow:var(--shadow)}
.phead{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:14px;padding-bottom:10px;border-bottom:1px solid var(--border)}
.charts{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;margin-top:12px}
.cbox{border-radius:10px;padding:10px}
.cbox h4{margin:0 0 6px;font-size:12px;color:var(--muted);display:flex;justify-content:space-between}
.cbox svg{width:100%;height:110px;display:block}
.fgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-bottom:10px}
.field label{display:block;font-size:12px;color:var(--muted);margin-bottom:4px}
.field input,.field select{width:100%;border-radius:8px;padding:7px 9px}
pre.cmd{background:var(--bg);border:1px solid var(--border);border-radius:8px;padding:10px;overflow-x:auto;font-size:12px;margin:8px 0;white-space:pre-wrap;word-break:break-all}
.msg{padding:8px 10px;border-radius:8px;font-size:12px;margin:8px 0}
.hide{display:none!important}
</style>
</head>
<body>
<div class="wrap">
<header>
<div class="brand"><div class="logo">EP</div><div><h1 id="title">${safeTitle}</h1><div class="pill"><span class="dot" id="liveDot"></span><span id="liveTxt">Connecting...</span></div></div></div>
<div class="controls"><button class="btn" id="viewBtn">Table</button><button class="btn" id="themeBtn">Theme</button><button class="btn" id="refreshBtn">Refresh</button><button class="btn pri" id="adminBtn">Admin</button></div>
</header>
<section class="kpis" id="kpis">
<div class="kpi"><div class="lbl">Nodes Online</div><div class="val" id="kOnline">0 / 0</div><div class="sub" id="kOffline">0 offline</div></div>
<div class="kpi"><div class="lbl">Fleet Avg CPU</div><div class="val" id="kCpu">0%</div><div class="sub">Active hosts</div></div>
<div class="kpi"><div class="lbl">Live Bandwidth</div><div class="val" id="kNet">0 B/s</div><div class="sub" id="kNetSub">↓ 0 · ↑ 0</div></div>
<div class="kpi"><div class="lbl">Total Traffic</div><div class="val" id="kTraffic">0 B</div><div class="sub" id="kTrafficSub">↓ 0 · ↑ 0</div></div>
<div class="kpi"><div class="lbl">HTTP Monitors</div><div class="val" id="kMon">0 / 0</div><div class="sub" id="kMonSub">0 down</div></div>
</section>
<div class="toolbar"><div class="tabs" id="groupTabs"></div><input class="inp" id="searchInp" placeholder="Filter name, region, tag..."></div>
<main id="content"></main>
<section id="monSec" class="hide"></section>
<section id="incSec" class="hide"></section>
</div>
<div class="modal" id="detailModal"><div class="panel">
<div class="phead"><div><strong id="dTitle">Node</strong> <span class="badge" id="dSub"></span></div><div class="controls"><div class="tabs" id="rangeTabs"></div><button class="btn sm" id="copyBadgeBtn">Copy Badge</button><button class="btn sm" id="closeDetail">Close</button></div></div>
<div id="dMeta" class="msg"></div><div id="dProbes" class="tabs" style="margin-bottom:8px"></div><div class="charts" id="dCharts"></div>
</div></div>
<div class="modal" id="adminModal"><div class="panel">
<div class="phead"><strong>Admin Console</strong><div class="controls"><button class="btn sm hide" id="logoutBtn">Logout</button><button class="btn sm" id="closeAdmin">Close</button></div></div>
<div id="loginBox"><div class="fgrid"><div class="field"><label>Admin Password</label><input id="loginPass" type="password" placeholder="ADMIN_PASSWORD"></div></div><button class="btn pri" id="loginBtn">Sign In</button><div id="loginMsg" class="msg hide"></div></div>
<div id="adminBox" class="hide">
<div class="tabs" style="margin-bottom:12px"><button class="tab on" data-atab="nodes">Nodes &amp; Tokens</button><button class="tab" data-atab="monitors">HTTP Monitors</button><button class="tab" data-atab="settings">Settings &amp; Alerts</button></div>
<div id="aNodesTab">
<form id="addNodeForm"><div class="fgrid">
<div class="field"><label>Node Name *</label><input id="nName" required placeholder="sg-vps-1"></div>
<div class="field"><label>Group</label><input id="nGroup" value="Default"></div>
<div class="field"><label>Region (ISO)</label><input id="nRegion" placeholder="SG / ID / US"></div>
<div class="field"><label>Interval (sec)</label><input id="nInterval" type="number" min="10" max="3600" value="60"></div>
<div class="field"><label>Ping Targets</label><input id="nTargets" placeholder="cf=1.1.1.1,sg=8.8.8.8"></div>
<div class="field"><label>Visibility</label><select id="nPub"><option value="1">Public</option><option value="0">Private</option></select></div>
</div><div class="controls"><button class="btn pri" type="submit" id="nodeSubmitBtn">Create Node &amp; Scoped Token</button><button class="btn hide" type="button" id="cancelNodeEdit">Cancel</button></div></form>
<div id="tokenReveal" class="msg hide"><div><strong>One-time Token:</strong> <code id="revTok"></code></div><div class="tabs" style="margin-top:8px"><button class="tab on" data-os="sh">Linux / macOS / OpenWrt</button><button class="tab" data-os="ps">Windows PowerShell</button><button class="tab" data-os="node">Node.js Probe</button></div><pre class="cmd" id="revCmd"></pre><button class="btn sm" id="copyCmdBtn">Copy Command</button></div>
<div id="adminNodesList" style="margin-top:14px"></div>
</div>
<div id="aMonitorsTab" class="hide">
<form id="addMonForm"><div class="fgrid">
<div class="field"><label>Name *</label><input id="mName" required placeholder="API Health"></div>
<div class="field"><label>URL *</label><input id="mUrl" type="url" required placeholder="https://api.example.com"></div>
<div class="field"><label>Method</label><select id="mMethod"><option>GET</option><option>HEAD</option></select></div>
<div class="field"><label>Expect Status (0=2xx)</label><input id="mCode" type="number" min="0" max="599" value="200"></div>
<div class="field"><label>Keyword</label><input id="mKw" placeholder="optional"></div>
<div class="field"><label>Interval (sec)</label><input id="mInt" type="number" min="60" max="3600" value="120"></div>
<div class="field"><label>Fail Threshold</label><input id="mFail" type="number" min="1" max="5" value="1"></div>
<div class="field"><label>Visibility</label><select id="mPub"><option value="1">Public</option><option value="0">Private</option></select></div>
</div><div class="controls"><button class="btn pri" type="submit" id="monSubmitBtn">Add HTTP Monitor</button><button class="btn hide" type="button" id="cancelMonEdit">Cancel</button></div></form>
<div id="monMsg" class="msg hide"></div>
<div id="adminMonsList" style="margin-top:14px"></div>
</div>
<div id="aSettingsTab" class="hide">
<form id="settingsForm"><div class="fgrid">
<div class="field"><label>Site Title</label><input id="sTitle"></div>
<div class="field"><label>Public Dashboard</label><select id="sPublic"><option value="true">Public</option><option value="false">Login Required</option></select></div>
<div class="field"><label>Offline Threshold (sec)</label><input id="sThresh" type="number" min="15" max="86400"></div>
<div class="field"><label>CPU Alert % (0=off)</label><input id="sCpuThr" type="number" min="0" max="100"></div>
<div class="field"><label>RAM Alert % (0=off)</label><input id="sRamThr" type="number" min="0" max="100"></div>
<div class="field"><label>Disk Alert % (0=off)</label><input id="sDiskThr" type="number" min="0" max="100"></div>
<div class="field"><label>Sustain Samples</label><input id="sSustain" type="number" min="1" max="10"></div>
<div class="field"><label>Telegram Bot Token</label><input id="sTgTok" placeholder="123456:ABC..."></div>
<div class="field"><label>Telegram Chat ID</label><input id="sTgChat" placeholder="-100123456"></div>
<div class="field"><label>Alert Webhook URL</label><input id="sWebhook" placeholder="https://hooks.example.com"></div>
</div><div class="controls"><button class="btn pri" type="submit">Save Settings</button><button class="btn" type="button" id="testAlertBtn">Send Test Alert</button></div></form>
<div id="settingsMsg" class="msg hide"></div>
</div>
</div>
</div></div>

<script>
const $=id=>document.getElementById(id),$$=s=>document.querySelectorAll(s),enc=encodeURIComponent,LS=localStorage,R=document.documentElement;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtB=b=>{b=Number(b||0);if(b<1024)return b.toFixed(0)+' B';const u=['KB','MB','GB','TB','PB'];let i=-1;while(b>=1024&&i<u.length-1){b/=1024;i++}return b.toFixed(b<10?1:0)+' '+u[i]};
const fmtUp=s=>{if(!s||s<=0)return '-';const d=Math.floor(s/86400),h=Math.floor((s%86400)/3600),m=Math.floor((s%3600)/60);return (d?d+'d ':'')+(h?h+'h ':'')+m+'m'};
const clr=p=>p>=85?'var(--bad)':p>=65?'var(--warn)':'var(--ok)';
const tg=(id,c)=>$(id).classList.toggle('hide',c),tx=(id,s)=>$(id).textContent=s,sh=(id,m)=>{tx(id,m);tg(id,0)},v=(id,x)=>x===undefined?$(id).value:($(id).value=x);
const cbox=(h,s)=>'<div class="cbox"><h4>'+h+'</h4>'+s+'</div>',btn=(a,t,c='')=>'<button class="btn sm'+(c?' '+c:'')+'" '+a+'>'+t+'</button>';
const tbl=(h,b)=>'<div class="tbl-wrap"><table>'+(h?'<thead><tr>'+h.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead>':'')+'<tbody>'+b+'</tbody></table></div>';
let snap=null,etag='',view=LS.getItem('ep_view')||'cards',group='All',query='',curId='',curKind='node',curRange='24h',curToken='',curOs='sh',timer=null,editNodeId='',editMonId='';

function applyTheme(t){R.setAttribute('data-theme',t);LS.setItem('ep_theme',t)}
applyTheme(LS.getItem('ep_theme')||'dark');

async function api(path,opt={}){
  const r=await fetch(path,{credentials:'same-origin',...opt});
  const d=r.status===204||r.status===304?null:await r.json().catch(()=>null);
  return {status:r.status,ok:r.ok,headers:r.headers,data:d};
}
const japi=(p,m,b)=>api(p,{method:m,headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});

function svgSpark(pts){
  if(!pts||pts.length<2)return '<svg class="spark"></svg>';
  const w=260,h=34,vals=pts.map(p=>Number(p.c||0));
  const max=Math.max(10,...vals),step=w/(vals.length-1);
  const d=vals.map((v,i)=>(i?'L':'M')+(i*step).toFixed(1)+','+(h-(v/max)*(h-6)-3).toFixed(1)).join(' ');
  return '<svg class="spark" viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="none"><path d="'+d+'" fill="none" stroke="var(--accent)" stroke-width="2"/><path d="'+d+' L'+w+','+h+' L0,'+h+' Z" fill="var(--accent)" fill-opacity="0.12"/></svg>';
}

function svgLine(pts,field,maxField,unit,color){
  if(!pts||!pts.length)return '<div class="sub">No data in range</div>';
  const w=340,h=110,vals=pts.map(p=>p[field]).filter(v=>v!==null&&v!==undefined);
  if(!vals.length)return '<div class="sub">No samples</div>';
  const maxVals=maxField?pts.map(p=>p[maxField]??p[field]).filter(v=>v!==null&&v!==undefined):vals;
  const hi=Math.max(1,...maxVals),lo=0,span=hi-lo||1,step=pts.length>1?w/(pts.length-1):w;
  const path=k=>pts.map((p,i)=>{const v=p[k];if(v===null||v===undefined)return '';const x=(i*step).toFixed(1),y=(h-8-((v-lo)/span)*(h-18)).toFixed(1);return x+','+y}).filter(Boolean);
  const avgPts=path(field),maxPts=maxField?path(maxField):[];
  const avgD=avgPts.map((pt,i)=>(i?'L':'M')+pt).join(' ');
  const maxD=maxPts.length?maxPts.map((pt,i)=>(i?'L':'M')+pt).join(' '):'';
  const last=vals[vals.length-1];
  const fmt=v=>unit==='B/s'?fmtB(v)+'/s':unit==='MB'?(v>=1024?(v/1024).toFixed(1)+'G':v.toFixed(0)+'M'):v.toFixed(1)+unit;
  return '<div><div style="font-size:12px;margin-bottom:4px;display:flex;justify-content:space-between"><span>Latest: <strong>'+esc(fmt(last))+'</strong></span><span>Peak: '+esc(fmt(Math.max(...maxVals)))+'</span></div><svg viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="none">'+(maxD?'<path d="'+maxD+'" fill="none" stroke="'+color+'" stroke-opacity="0.38" stroke-dasharray="3 3" stroke-width="1.5"/>':'')+'<path d="'+avgD+'" fill="none" stroke="'+color+'" stroke-width="2"/></svg></div>';
}

function render(){
  if(!snap)return;
  tx('title',snap.site_title||'Edge Pulse');
  document.title=snap.site_title||'Edge Pulse';
  const s=snap.summary;
  tx('kOnline',s.online+' / '+s.total);
  tx('kOffline',s.offline+' offline');
  tx('kCpu',s.avg_cpu+'%');
  tx('kNet',fmtB(s.total_rx_bps+s.total_tx_bps)+'/s');
  tx('kNetSub','↓ '+fmtB(s.total_rx_bps)+'/s · ↑ '+fmtB(s.total_tx_bps)+'/s');
  tx('kTraffic',fmtB(s.total_rx_bytes+s.total_tx_bytes));
  tx('kTrafficSub','↓ '+fmtB(s.total_rx_bytes)+' · ↑ '+fmtB(s.total_tx_bytes));
  const ms=snap.monitor_summary||{total:0,up:0,down:0,pending:0};
  tx('kMon',ms.up+' / '+ms.total);
  tx('kMonSub',ms.down+' down'+(ms.pending?' · '+ms.pending+' wait':''));
  tx('adminBtn',snap.is_admin?'Admin ✓':'Admin');

  const groups=['All',...new Set(snap.nodes.map(n=>n.group_name||'Default'))];
  $('groupTabs').innerHTML=groups.map(g=>'<button class="tab '+(g===group?'on':'')+'" data-g="'+esc(g)+'">'+esc(g)+'</button>').join('');

  const q=query.toLowerCase();
  const list=snap.nodes.filter(n=>{
    if(group!=='All'&&(n.group_name||'Default')!==group)return false;
    if(!q)return true;
    return [n.name,n.id,n.region,n.os,...(n.tags||[])].join(' ').toLowerCase().includes(q);
  });
  const mons=(snap.monitors||[]).filter(m=>!q||[m.name,m.id,m.url,m.status].join(' ').toLowerCase().includes(q));

  if(!list.length){
    $('content').innerHTML=mons.length?'':'<div class="empty">No nodes match. Open <strong>Admin</strong> to add your first server or adjust filters.</div>';
  }else if(view==='table'){
    $('content').innerHTML=tbl(['Node','Region','CPU','RAM','Disk','Net ↓/↑','Load','Ping','Uptime'],
      list.map(n=>{
        const m=n.latest||{},ramPct=n.ram_total_mb?Math.min(100,(m.ram_used_mb/n.ram_total_mb)*100):0,dskPct=n.disk_total_gb?Math.min(100,(m.disk_used_gb/n.disk_total_gb)*100):0;
        const al=n.active_alerts?.length?' <span class="badge bad">⚠ '+esc(n.active_alerts.join(',').toUpperCase())+'</span>':'';
        return '<tr data-id="'+esc(n.id)+'"><td><span class="dot '+(n.online?'':'off')+'"></span> '+esc(n.name)+al+'</td><td>'+esc(n.region||'-')+'</td><td>'+Number(m.cpu||0).toFixed(1)+'%</td><td>'+ramPct.toFixed(0)+'%</td><td>'+dskPct.toFixed(0)+'%</td><td>'+fmtB(m.net_rx_bps)+'/s / '+fmtB(m.net_tx_bps)+'/s</td><td>'+Number(m.load1||0).toFixed(2)+'</td><td>'+(m.ping_ms!=null?m.ping_ms+'ms':'-')+'</td><td>'+fmtUp(m.uptime_s)+'</td></tr>';
      }).join(''));
  }else{
    $('content').innerHTML='<div class="grid">'+list.map(n=>{
      const m=n.latest||{},cpu=Number(m.cpu||0),ramPct=n.ram_total_mb?Math.min(100,(m.ram_used_mb/n.ram_total_mb)*100):0,dskPct=n.disk_total_gb?Math.min(100,(m.disk_used_gb/n.disk_total_gb)*100):0;
      const bar=(lbl,pct,txt)=>'<div class="brow"><span>'+lbl+'</span><div class="track"><div class="fill" style="width:'+pct.toFixed(1)+'%;background:'+clr(pct)+'"></div></div><span style="text-align:right">'+esc(txt)+'</span></div>';
      const al=n.active_alerts?.length?'<span class="badge bad">⚠ '+esc(n.active_alerts.join(',').toUpperCase())+'</span> ':'';
      return '<article class="card" data-id="'+esc(n.id)+'">'+
        '<div class="ctop"><div class="cname"><span class="dot '+(n.online?'':(n.last_seen_at?'off':'wait'))+'"></span><span>'+esc(n.name)+'</span></div><div>'+al+(n.region?'<span class="badge">'+esc(n.region)+'</span> ':'')+'<span class="badge">'+esc(n.arch||'-')+'</span></div></div>'+
        '<div class="bars">'+bar('CPU',cpu,cpu.toFixed(1)+'%')+bar('RAM',ramPct,ramPct.toFixed(0)+'%')+bar('Disk',dskPct,dskPct.toFixed(0)+'%')+'</div>'+
        svgSpark(m.sparkline)+
        '<div class="meta"><span>↓ '+fmtB(m.net_rx_bps)+'/s · ↑ '+fmtB(m.net_tx_bps)+'/s</span><span>'+(m.ping_ms!=null?m.ping_ms+'ms · ':'')+'Up '+fmtUp(m.uptime_s)+'</span></div>'+
        '</article>';
    }).join('')+'</div>';
  }

  tg('monSec',!(snap.monitors&&snap.monitors.length));
  if(snap.monitors&&snap.monitors.length){
    $('monSec').innerHTML='<div class="sec-h"><span>HTTP Uptime Monitors</span><span>'+ms.up+' / '+ms.total+' up</span></div>'+
      (mons.length?'<div class="grid">'+mons.map(m=>{
        const ch=m.checks||[],pad=Math.max(0,30-ch.length);
        const bars='<i class="ub na"></i>'.repeat(pad)+ch.map(c=>'<i class="ub '+(c.ok?'':'dn')+'" title="'+esc((c.code||'-')+' · '+(c.ms!=null?c.ms+'ms':'err'))+'"></i>').join('');
        return '<article class="card" data-mid="'+esc(m.id)+'">'+
          '<div class="ctop"><div class="cname"><span class="dot '+(m.status==='up'?'':(m.status==='down'?'off':'wait'))+'"></span><span>'+esc(m.name)+'</span></div><div><span class="badge">'+(m.last_status_code||esc(m.method))+'</span> <span class="badge">'+(m.last_latency_ms!=null?m.last_latency_ms+'ms':'-')+'</span></div></div>'+
          '<div class="sub" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+esc(m.url)+'</div>'+
          '<div class="ubars">'+bars+'</div>'+
          '<div class="meta"><span>Uptime '+(m.uptime_recent_pct!=null?m.uptime_recent_pct.toFixed(1)+'%':'-')+'</span><span>'+esc(m.last_error||(m.last_checked_at?'Every '+m.interval_s+'s':'Pending'))+'</span></div>'+
          '</article>';
      }).join('')+'</div>':'<div class="empty">No monitors match filter.</div>');
  }
  const incs=(snap.incidents||[]).filter(e=>!q||[e.target_name,e.target_id,e.message,e.event_type].join(' ').toLowerCase().includes(q));
  tg('incSec',!(snap.incidents&&snap.incidents.length));
  if(snap.incidents&&snap.incidents.length){
    $('incSec').innerHTML='<div class="sec-h"><span>Recent Incidents</span><span>'+incs.length+'</span></div>'+
      (incs.length?tbl(0,incs.map(e=>{
        const dc=e.severity==='critical'?'off':(e.severity==='warning'?'wait':'');
        return '<tr><td><span class="dot '+dc+'"></span> '+esc(e.target_name)+'</td><td style="white-space:normal">'+esc(e.message)+'</td><td>'+esc(new Date(e.ts).toLocaleString())+'</td></tr>';
      }).join('')):'<div class="empty">No incidents match filter.</div>');
  }
}

async function poll(force=false){
  if(document.visibilityState==='hidden'&&!force)return;
  const headers={};
  if(etag&&!force)headers['If-None-Match']=etag;
  const r=await api('/api/v1/snapshot',{headers});
  if(r.status===304){$('liveDot').className='dot';$('liveTxt').textContent='Live · 5s';return}
  if(r.status===401){
    $('liveDot').className='dot wait';$('liveTxt').textContent='Private dashboard';
    $('content').innerHTML='<div class="empty">Dashboard is private. Click <strong>Admin</strong> to sign in.</div>';
    return;
  }
  if(!r.ok||!r.data){$('liveDot').className='dot off';$('liveTxt').textContent='Error '+r.status;return}
  etag=r.headers.get('ETag')||'';
  snap=r.data;
  $('liveDot').className='dot';$('liveTxt').textContent='Live · 5s';
  render();
  if(snap.is_admin&&$('adminModal').classList.contains('open')){renderAdminNodes();renderAdminMons()}
}

function schedule(){
  clearInterval(timer);
  timer=setInterval(()=>{if(document.visibilityState==='visible')poll()},5000);
}
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='visible'){poll();$('liveTxt').textContent='Live · 5s'}
  else{$('liveTxt').textContent='Paused (hidden)'}
});

async function openDetail(id,kind='node'){
  curId=id;curKind=kind;$('copyBadgeBtn').textContent='Copy Badge';
  $('rangeTabs').innerHTML=['1h','6h','24h','7d','30d','365d'].map(r=>'<button class="tab '+(r===curRange?'on':'')+'" data-r="'+r+'">'+r+'</button>').join('');
  if(kind==='monitor'){
    const mon=snap?.monitors?.find(x=>x.id===id);
    if(!mon)return;
    $('dTitle').textContent=mon.name;
    $('dSub').textContent=mon.method+' · '+mon.status.toUpperCase();
    $('dProbes').innerHTML='';
    $('detailModal').classList.add('open');
    $('dCharts').innerHTML='<div class="sub">Loading...</div>';
    const res=await api('/api/v1/monitors/'+enc(id)+'/history?range='+curRange);
    const pts=res.data?.points||[];
    $('dMeta').textContent='URL: '+mon.url+' | Expect: '+(mon.expected_status||'2xx')+' | Interval: '+mon.interval_s+'s | Uptime ('+curRange+'): '+(res.data?.uptime_pct!=null?res.data.uptime_pct+'%':'-')+(mon.last_error?' | Error: '+mon.last_error:'');
    $('dCharts').innerHTML=cbox('Latency (ms)',svgLine(pts,'latency_ms','latency_max_ms','ms','#38bdf8'))+cbox('Uptime (%)',svgLine(pts,'uptime_pct',null,'%','#22c55e'));
    return;
  }
  const node=snap?.nodes?.find(n=>n.id===id);
  if(!node)return;
  $('dTitle').textContent=node.name;
  $('dSub').textContent=[node.region,node.os,node.arch].filter(Boolean).join(' · ')||node.id;
  const m=node.latest||{};
  $('dMeta').textContent='CPU: '+(node.cpu_model||'-')+' ('+node.cpu_cores+'c) | RAM: '+Math.round(m.ram_used_mb||0)+'/'+Math.round(node.ram_total_mb||0)+' MB | Disk: '+Number(m.disk_used_gb||0).toFixed(1)+'/'+Number(node.disk_total_gb||0).toFixed(1)+' GB | Load: '+(m.load1??0)+(node.ip_v4?' | IPv4: '+node.ip_v4:'');
  $('dProbes').innerHTML=(m.probes||[]).map(p=>'<span class="badge">'+esc(p.name)+': '+(p.ms!=null?p.ms+'ms':'timeout')+'</span>').join('');
  $('detailModal').classList.add('open');
  $('dCharts').innerHTML='<div class="sub">Loading...</div>';
  const res=await api('/api/v1/nodes/'+enc(id)+'/history?range='+curRange);
  const pts=res.data?.points||[];
  $('dCharts').innerHTML=
    cbox('CPU (%)',svgLine(pts,'cpu','cpu_max','%','#38bdf8'))+
    cbox('RAM (MB)',svgLine(pts,'ram_used_mb','ram_max_mb','MB','#22c55e'))+
    cbox('Net RX',svgLine(pts,'net_rx_bps','net_rx_max_bps','B/s','#a855f7'))+
    cbox('Net TX',svgLine(pts,'net_tx_bps','net_tx_max_bps','B/s','#ec4899'))+
    cbox('Ping (ms)',svgLine(pts,'ping_ms',null,'ms','#f59e0b'));
}

function buildCmd(tok,os){
  const o=location.origin;
  if(os==='ps')return 'irm '+o+'/agent/install.ps1 -OutFile install.ps1; .\\\\install.ps1 -Token '+tok;
  if(os==='node')return 'curl -fsSL '+o+'/agent/probe.mjs -o probe.mjs && node probe.mjs --url '+o+' --token '+tok;
  return 'curl -fsSL '+o+'/agent/install.sh | sh -s -- install --token '+tok;
}

function showToken(tok){
  curToken=tok;
  $('revTok').textContent=tok;
  $('revCmd').textContent=buildCmd(tok,curOs);
  $('tokenReveal').classList.remove('hide');
}

function renderAdminNodes(){
  const nodes=snap?.nodes||[];
  $('adminNodesList').innerHTML=nodes.length?tbl(['Name','ID','Hint','Interval','Actions'],
    nodes.map(n=>'<tr><td>'+esc(n.name)+'</td><td><code>'+esc(n.id)+'</code></td><td><code>'+esc(n.token_hint||'')+'</code></td><td>'+n.report_interval_s+'s</td><td>'+btn('data-edit="'+esc(n.id)+'"','Edit')+' '+btn('data-rot="'+esc(n.id)+'"','Rotate Token')+' '+btn('data-del="'+esc(n.id)+'"','Delete','danger')+'</td></tr>').join('')
  ):'<div class="sub">No nodes yet.</div>';
}

function renderAdminMons(){
  const mons=snap?.monitors||[];
  $('adminMonsList').innerHTML=mons.length?tbl(['Name','URL','Status','Latency','Actions'],
    mons.map(m=>'<tr><td>'+esc(m.name)+'</td><td style="max-width:220px;overflow:hidden;text-overflow:ellipsis">'+esc(m.url)+'</td><td>'+esc(m.enabled?m.status:'paused')+'</td><td>'+(m.last_latency_ms!=null?m.last_latency_ms+'ms':'-')+'</td><td>'+btn('data-medit="'+esc(m.id)+'"','Edit')+' '+btn('data-mtog="'+esc(m.id)+'"',m.enabled?'Pause':'Resume')+' '+btn('data-mchk="'+esc(m.id)+'"','Check')+' '+btn('data-mdel="'+esc(m.id)+'"','Delete','danger')+'</td></tr>').join('')
  ):'<div class="sub">No monitors yet.</div>';
}

async function openAdmin(){
  $('adminModal').classList.add('open');
  const me=await api('/api/v1/auth/me');
  const ok=Boolean(me.data?.authenticated);
  tg('loginBox',ok);tg('adminBox',!ok);tg('logoutBtn',!ok);
  if(ok){
    await poll(true);
    renderAdminNodes();renderAdminMons();
    const sr=await api('/api/v1/admin/settings');
    if(sr.ok&&sr.data){
      const d=sr.data;
      v('sTitle',d.site_title||'Edge Pulse');v('sPublic',String(d.public_dashboard!==false));v('sThresh',d.offline_threshold_s||180);
      v('sCpuThr',d.cpu_alert_threshold??0);v('sRamThr',d.ram_alert_threshold??0);v('sDiskThr',d.disk_alert_threshold??0);v('sSustain',d.alert_sustain_samples??2);
      v('sTgTok',d.telegram_bot_token||'');v('sTgChat',d.telegram_chat_id||'');v('sWebhook',d.alert_webhook_url||'');
    }
  }
}

$('viewBtn').onclick=()=>{view=view==='cards'?'table':'cards';LS.setItem('ep_view',view);tx('viewBtn',view==='cards'?'Table':'Cards');render()};
tx('viewBtn',view==='cards'?'Table':'Cards');
$('themeBtn').onclick=()=>applyTheme(R.getAttribute('data-theme')==='dark'?'light':'dark');
$('refreshBtn').onclick=()=>poll(true);
$('adminBtn').onclick=openAdmin;
$('closeDetail').onclick=()=>$('detailModal').classList.remove('open');
$('copyBadgeBtn').onclick=()=>{if(!curId)return;const md='!['+$('dTitle').textContent+']('+location.origin+'/api/v1/badges/'+curKind+'/'+enc(curId)+'.svg)';navigator.clipboard?.writeText(md);tx('copyBadgeBtn','Copied!');setTimeout(()=>{if($('copyBadgeBtn').textContent==='Copied!')tx('copyBadgeBtn','Copy Badge')},1500)};
$('closeAdmin').onclick=()=>$('adminModal').classList.remove('open');
$('searchInp').oninput=e=>{query=e.target.value;render()};
$('groupTabs').onclick=e=>{const g=e.target.dataset?.g;if(g){group=g;render()}};
$('rangeTabs').onclick=e=>{const r=e.target.dataset?.r;if(r&&curId){curRange=r;openDetail(curId,curKind)}};
$('content').onclick=e=>{const el=e.target.closest('[data-id]');if(el)openDetail(el.dataset.id,'node')};
$('monSec').onclick=e=>{const el=e.target.closest('[data-mid]');if(el)openDetail(el.dataset.mid,'monitor')};

$('loginBtn').onclick=async()=>{
  const r=await japi('/api/v1/auth/login','POST',{password:v('loginPass')});
  if(!r.ok)return sh('loginMsg',r.data?.error||'Invalid password');
  tg('loginMsg',1);v('loginPass','');openAdmin();
};
$('logoutBtn').onclick=async()=>{await api('/api/v1/auth/logout',{method:'POST'});$('adminModal').classList.remove('open');poll(true)};

$$('[data-atab]').forEach(b=>b.onclick=()=>{
  $$('[data-atab]').forEach(x=>x.classList.remove('on'));
  b.classList.add('on');
  const t=b.dataset.atab;
  tg('aNodesTab',t!=='nodes');tg('aMonitorsTab',t!=='monitors');tg('aSettingsTab',t!=='settings');
});

$$('[data-os]').forEach(b=>b.onclick=()=>{
  $$('[data-os]').forEach(x=>x.classList.remove('on'));
  b.classList.add('on');curOs=b.dataset.os;
  if(curToken)tx('revCmd',buildCmd(curToken,curOs));
});

$('copyCmdBtn').onclick=()=>navigator.clipboard?.writeText($('revCmd').textContent);

function resetNodeForm(){editNodeId='';$('addNodeForm').reset();v('nGroup','Default');v('nInterval','60');v('nPub','1');tx('nodeSubmitBtn','Create Node & Scoped Token');tg('cancelNodeEdit',1)}
$('cancelNodeEdit').onclick=resetNodeForm;

$('addNodeForm').onsubmit=async e=>{
  e.preventDefault();
  const payload={name:v('nName'),group_name:v('nGroup'),region:v('nRegion'),report_interval_s:Number(v('nInterval')||60),ping_targets:v('nTargets'),is_public:v('nPub')==='1'};
  const r=await japi('/api/v1/admin/nodes'+(editNodeId?'/'+enc(editNodeId):''),editNodeId?'PATCH':'POST',payload);
  if(!r.ok)return;
  if(r.data?.token)showToken(r.data.token);
  resetNodeForm();await poll(true);
};

$('adminNodesList').onclick=async e=>{
  const ed=e.target.dataset?.edit,rot=e.target.dataset?.rot,del=e.target.dataset?.del;
  if(ed){const n=snap?.nodes?.find(x=>x.id===ed);if(!n)return;editNodeId=ed;v('nName',n.name);v('nGroup',n.group_name||'Default');v('nRegion',n.region||'');v('nInterval',String(n.report_interval_s||60));v('nTargets',n.ping_targets||'');v('nPub',n.is_public?'1':'0');tx('nodeSubmitBtn','Save Node');tg('cancelNodeEdit',0)}
  if(rot){const r=await api('/api/v1/admin/nodes/'+enc(rot)+'/rotate-token',{method:'POST'});if(r.ok&&r.data?.token){showToken(r.data.token);await poll(true)}}
  if(del&&confirm('Delete node '+del+'?')){if(editNodeId===del)resetNodeForm();await api('/api/v1/admin/nodes/'+enc(del),{method:'DELETE'});await poll(true)}
};

function resetMonForm(){editMonId='';$('addMonForm').reset();v('mMethod','GET');v('mCode','200');v('mInt','120');v('mFail','1');v('mPub','1');tx('monSubmitBtn','Add HTTP Monitor');tg('cancelMonEdit',1)}
$('cancelMonEdit').onclick=resetMonForm;

$('addMonForm').onsubmit=async e=>{
  e.preventDefault();
  const payload={name:v('mName'),url:v('mUrl'),method:v('mMethod'),expected_status:Number(v('mCode')||0),keyword:v('mKw'),interval_s:Number(v('mInt')||120),fail_threshold:Number(v('mFail')||1),is_public:v('mPub')==='1'};
  const isEd=Boolean(editMonId);
  const r=await japi('/api/v1/admin/monitors'+(isEd?'/'+enc(editMonId):''),isEd?'PATCH':'POST',payload);
  sh('monMsg',r.ok?(isEd?'Monitor updated.':'Monitor created.'):(r.data?.error||(isEd?'Update failed':'Create failed')));
  if(r.ok){resetMonForm();await poll(true)}
};

$('adminMonsList').onclick=async e=>{
  const ed=e.target.dataset?.medit,tog=e.target.dataset?.mtog,chk=e.target.dataset?.mchk,del=e.target.dataset?.mdel;
  if(ed){const m=snap?.monitors?.find(x=>x.id===ed);if(!m)return;editMonId=ed;v('mName',m.name);v('mUrl',m.url);v('mMethod',m.method||'GET');v('mCode',String(m.expected_status??200));v('mKw',m.keyword||'');v('mInt',String(m.interval_s||120));v('mFail',String(m.fail_threshold||1));v('mPub',m.is_public?'1':'0');tx('monSubmitBtn','Save Monitor');tg('cancelMonEdit',0)}
  if(tog){const m=snap?.monitors?.find(x=>x.id===tog);if(!m)return;const r=await japi('/api/v1/admin/monitors/'+enc(tog),'PATCH',{enabled:!m.enabled});if(!r.ok)sh('monMsg',r.data?.error||'Toggle failed');await poll(true)}
  if(chk){const r=await api('/api/v1/admin/monitors/'+enc(chk)+'/check',{method:'POST'});sh('monMsg',r.ok?'Checked: '+(r.data?.check?.ok?'UP':'DOWN ('+(r.data?.check?.error||r.data?.check?.status_code)+')'):'Check failed');await poll(true)}
  if(del&&confirm('Delete monitor '+del+'?')){if(editMonId===del)resetMonForm();await api('/api/v1/admin/monitors/'+enc(del),{method:'DELETE'});await poll(true)}
};

$('settingsForm').onsubmit=async e=>{
  e.preventDefault();
  const r=await japi('/api/v1/admin/settings','PUT',{
    site_title:v('sTitle'),public_dashboard:v('sPublic')==='true',
    offline_threshold_s:Number(v('sThresh')||180),
    cpu_alert_threshold:Number(v('sCpuThr')||0),ram_alert_threshold:Number(v('sRamThr')||0),
    disk_alert_threshold:Number(v('sDiskThr')||0),alert_sustain_samples:Number(v('sSustain')||2),
    telegram_bot_token:v('sTgTok'),telegram_chat_id:v('sTgChat'),alert_webhook_url:v('sWebhook')
  });
  sh('settingsMsg',r.ok?'Settings saved.':(r.data?.error||'Save failed'));poll(true);
};

$('testAlertBtn').onclick=async()=>{
  const r=await api('/api/v1/admin/alerts/test',{method:'POST'});
  sh('settingsMsg',r.ok?'Sent: '+(r.data?.sent?.join(', ')||'none')+(r.data?.errors?.length?' | Errors: '+r.data.errors.join(', '):''):'Failed');
};

poll(true);schedule();
</script>
</body>
</html>`.replace(/\n[ \t]+/g, '\n').replace(/\n{2,}/g, '\n');
}
