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
.pill{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;background:var(--card);border:1px solid var(--border);font-size:12px;color:var(--muted)}
.dot{width:8px;height:8px;border-radius:50%;background:var(--ok);display:inline-block}
.dot.off{background:var(--bad)}.dot.wait{background:var(--warn)}
.controls{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
button,input,select,textarea{font:inherit;color:inherit}
.btn{background:var(--card);border:1px solid var(--border);padding:6px 11px;border-radius:8px;cursor:pointer;font-size:13px;transition:.15s}
.btn:hover{border-color:var(--accent)}
.btn.pri{background:var(--accent);color:#fff;border-color:transparent;font-weight:600}
.btn.danger{border-color:var(--bad);color:var(--bad)}
.btn.sm{padding:4px 8px;font-size:12px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:12px;margin-bottom:16px}
.kpi{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:12px 14px;box-shadow:var(--shadow)}
.kpi .lbl{font-size:12px;color:var(--muted);margin-bottom:4px}
.kpi .val{font-size:20px;font-weight:700;letter-spacing:-.02em}
.kpi .sub{font-size:12px;color:var(--muted);margin-top:2px}
.toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;margin-bottom:14px}
.tabs{display:flex;flex-wrap:wrap;gap:6px}
.tab{background:transparent;border:1px solid var(--border);padding:4px 10px;border-radius:999px;cursor:pointer;font-size:12px;color:var(--muted)}
.tab.on{background:var(--accent);border-color:transparent;color:#fff;font-weight:600}
.inp{background:var(--card);border:1px solid var(--border);border-radius:8px;padding:6px 10px;font-size:13px;min-width:180px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:14px}
.card{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:14px;box-shadow:var(--shadow);cursor:pointer;transition:transform .12s,border-color .15s}
.card:hover{transform:translateY(-2px);border-color:var(--accent)}
.ctop{display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:10px}
.cname{font-weight:700;font-size:15px;display:flex;align-items:center;gap:7px}
.badge{font-size:11px;padding:2px 6px;border-radius:6px;background:var(--card2);border:1px solid var(--border);color:var(--muted)}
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
.tbl-wrap{overflow-x:auto;background:var(--card);border:1px solid var(--border);border-radius:12px}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{padding:10px 12px;text-align:left;border-bottom:1px solid var(--border);white-space:nowrap}
th{color:var(--muted);font-weight:600;font-size:12px}
tr:hover td{background:var(--card2);cursor:pointer}
.empty{text-align:center;padding:42px 16px;background:var(--card);border:1px dashed var(--border);border-radius:14px;color:var(--muted)}
.modal{position:fixed;inset:0;background:rgba(2,6,14,.72);display:none;align-items:center;justify-content:center;padding:14px;z-index:50}
.modal.open{display:flex}
.panel{background:var(--card);border:1px solid var(--border);border-radius:16px;width:min(860px,100%);max-height:90vh;overflow-y:auto;padding:18px;box-shadow:var(--shadow)}
.phead{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:14px;padding-bottom:10px;border-bottom:1px solid var(--border)}
.charts{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;margin-top:12px}
.cbox{background:var(--card2);border:1px solid var(--border);border-radius:10px;padding:10px}
.cbox h4{margin:0 0 6px;font-size:12px;color:var(--muted);display:flex;justify-content:space-between}
.cbox svg{width:100%;height:110px;display:block}
.fgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-bottom:10px}
.field label{display:block;font-size:12px;color:var(--muted);margin-bottom:4px}
.field input,.field select{width:100%;background:var(--card2);border:1px solid var(--border);border-radius:8px;padding:7px 9px}
pre.cmd{background:var(--bg);border:1px solid var(--border);border-radius:8px;padding:10px;overflow-x:auto;font-size:12px;margin:8px 0;white-space:pre-wrap;word-break:break-all}
.msg{padding:8px 10px;border-radius:8px;font-size:12px;margin:8px 0;background:var(--card2);border:1px solid var(--border)}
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
</div>
<div class="modal" id="detailModal"><div class="panel">
<div class="phead"><div><strong id="dTitle">Node</strong> <span class="badge" id="dSub"></span></div><div class="controls"><div class="tabs" id="rangeTabs"></div><button class="btn sm" id="closeDetail">Close</button></div></div>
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
</div><button class="btn pri" type="submit">Create Node &amp; Scoped Token</button></form>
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
</div><button class="btn pri" type="submit">Add HTTP Monitor</button></form>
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
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtB=b=>{b=Number(b||0);if(b<1024)return b.toFixed(0)+' B';const u=['KB','MB','GB','TB','PB'];let i=-1;while(b>=1024&&i<u.length-1){b/=1024;i++}return b.toFixed(b<10?1:0)+' '+u[i]};
const fmtUp=s=>{if(!s||s<=0)return '-';const d=Math.floor(s/86400),h=Math.floor((s%86400)/3600),m=Math.floor((s%3600)/60);return (d?d+'d ':'')+(h?h+'h ':'')+m+'m'};
const clr=p=>p>=85?'var(--bad)':p>=65?'var(--warn)':'var(--ok)';
let snap=null,etag='',view=localStorage.getItem('ep_view')||'cards',group='All',query='',curId='',curKind='node',curRange='24h',curToken='',curOs='sh',timer=null;

function applyTheme(t){document.documentElement.setAttribute('data-theme',t);localStorage.setItem('ep_theme',t)}
applyTheme(localStorage.getItem('ep_theme')||'dark');

async function api(path,opt={}){
  const r=await fetch(path,{credentials:'same-origin',...opt});
  const d=r.status===204||r.status===304?null:await r.json().catch(()=>null);
  return {status:r.status,ok:r.ok,headers:r.headers,data:d};
}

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
  $('title').textContent=snap.site_title||'Edge Pulse';
  document.title=snap.site_title||'Edge Pulse';
  const s=snap.summary;
  $('kOnline').textContent=s.online+' / '+s.total;
  $('kOffline').textContent=s.offline+' offline';
  $('kCpu').textContent=s.avg_cpu+'%';
  $('kNet').textContent=fmtB(s.total_rx_bps+s.total_tx_bps)+'/s';
  $('kNetSub').textContent='↓ '+fmtB(s.total_rx_bps)+'/s · ↑ '+fmtB(s.total_tx_bps)+'/s';
  $('kTraffic').textContent=fmtB(s.total_rx_bytes+s.total_tx_bytes);
  $('kTrafficSub').textContent='↓ '+fmtB(s.total_rx_bytes)+' · ↑ '+fmtB(s.total_tx_bytes);
  const ms=snap.monitor_summary||{total:0,up:0,down:0,pending:0};
  $('kMon').textContent=ms.up+' / '+ms.total;
  $('kMonSub').textContent=ms.down+' down'+(ms.pending?' · '+ms.pending+' wait':'');
  $('adminBtn').textContent=snap.is_admin?'Admin ✓':'Admin';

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
    $('content').innerHTML='<div class="tbl-wrap"><table><thead><tr><th>Node</th><th>Region</th><th>CPU</th><th>RAM</th><th>Disk</th><th>Net ↓/↑</th><th>Load</th><th>Ping</th><th>Uptime</th></tr></thead><tbody>'+
      list.map(n=>{
        const m=n.latest||{},ramPct=n.ram_total_mb?Math.min(100,(m.ram_used_mb/n.ram_total_mb)*100):0,dskPct=n.disk_total_gb?Math.min(100,(m.disk_used_gb/n.disk_total_gb)*100):0;
        const al=n.active_alerts?.length?' <span class="badge bad">⚠ '+esc(n.active_alerts.join(',').toUpperCase())+'</span>':'';
        return '<tr data-id="'+esc(n.id)+'"><td><span class="dot '+(n.online?'':'off')+'"></span> '+esc(n.name)+al+'</td><td>'+esc(n.region||'-')+'</td><td>'+Number(m.cpu||0).toFixed(1)+'%</td><td>'+ramPct.toFixed(0)+'%</td><td>'+dskPct.toFixed(0)+'%</td><td>'+fmtB(m.net_rx_bps)+'/s / '+fmtB(m.net_tx_bps)+'/s</td><td>'+Number(m.load1||0).toFixed(2)+'</td><td>'+(m.ping_ms!=null?m.ping_ms+'ms':'-')+'</td><td>'+fmtUp(m.uptime_s)+'</td></tr>';
      }).join('')+'</tbody></table></div>';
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

  $('monSec').classList.toggle('hide',!(snap.monitors&&snap.monitors.length));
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
  curId=id;curKind=kind;
  $('rangeTabs').innerHTML=['1h','6h','24h','7d','30d','365d'].map(r=>'<button class="tab '+(r===curRange?'on':'')+'" data-r="'+r+'">'+r+'</button>').join('');
  if(kind==='monitor'){
    const mon=snap?.monitors?.find(x=>x.id===id);
    if(!mon)return;
    $('dTitle').textContent=mon.name;
    $('dSub').textContent=mon.method+' · '+mon.status.toUpperCase();
    $('dProbes').innerHTML='';
    $('detailModal').classList.add('open');
    $('dCharts').innerHTML='<div class="sub">Loading...</div>';
    const res=await api('/api/v1/monitors/'+encodeURIComponent(id)+'/history?range='+curRange);
    const pts=res.data?.points||[];
    $('dMeta').textContent='URL: '+mon.url+' | Expect: '+(mon.expected_status||'2xx')+' | Interval: '+mon.interval_s+'s | Uptime ('+curRange+'): '+(res.data?.uptime_pct!=null?res.data.uptime_pct+'%':'-')+(mon.last_error?' | Error: '+mon.last_error:'');
    $('dCharts').innerHTML=
      '<div class="cbox"><h4>Latency (ms)</h4>'+svgLine(pts,'latency_ms','latency_max_ms','ms','#38bdf8')+'</div>'+
      '<div class="cbox"><h4>Uptime (%)</h4>'+svgLine(pts,'uptime_pct',null,'%','#22c55e')+'</div>';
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
  const res=await api('/api/v1/nodes/'+encodeURIComponent(id)+'/history?range='+curRange);
  const pts=res.data?.points||[];
  $('dCharts').innerHTML=
    '<div class="cbox"><h4>CPU (%)</h4>'+svgLine(pts,'cpu','cpu_max','%','#38bdf8')+'</div>'+
    '<div class="cbox"><h4>RAM (MB)</h4>'+svgLine(pts,'ram_used_mb','ram_max_mb','MB','#22c55e')+'</div>'+
    '<div class="cbox"><h4>Net RX</h4>'+svgLine(pts,'net_rx_bps','net_rx_max_bps','B/s','#a855f7')+'</div>'+
    '<div class="cbox"><h4>Ping (ms)</h4>'+svgLine(pts,'ping_ms',null,'ms','#f59e0b')+'</div>';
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
  $('adminNodesList').innerHTML=nodes.length?'<div class="tbl-wrap"><table><thead><tr><th>Name</th><th>ID</th><th>Hint</th><th>Interval</th><th>Actions</th></tr></thead><tbody>'+
    nodes.map(n=>'<tr><td>'+esc(n.name)+'</td><td><code>'+esc(n.id)+'</code></td><td><code>'+esc(n.token_hint||'')+'</code></td><td>'+n.report_interval_s+'s</td><td><button class="btn sm" data-rot="'+esc(n.id)+'">Rotate Token</button> <button class="btn sm danger" data-del="'+esc(n.id)+'">Delete</button></td></tr>').join('')+
    '</tbody></table></div>':'<div class="sub">No nodes yet.</div>';
}

function renderAdminMons(){
  const mons=snap?.monitors||[];
  $('adminMonsList').innerHTML=mons.length?'<div class="tbl-wrap"><table><thead><tr><th>Name</th><th>URL</th><th>Status</th><th>Latency</th><th>Actions</th></tr></thead><tbody>'+
    mons.map(m=>'<tr><td>'+esc(m.name)+'</td><td style="max-width:220px;overflow:hidden;text-overflow:ellipsis">'+esc(m.url)+'</td><td>'+esc(m.status)+'</td><td>'+(m.last_latency_ms!=null?m.last_latency_ms+'ms':'-')+'</td><td><button class="btn sm" data-mchk="'+esc(m.id)+'">Check</button> <button class="btn sm danger" data-mdel="'+esc(m.id)+'">Delete</button></td></tr>').join('')+
    '</tbody></table></div>':'<div class="sub">No monitors yet.</div>';
}

async function openAdmin(){
  $('adminModal').classList.add('open');
  const me=await api('/api/v1/auth/me');
  const ok=Boolean(me.data?.authenticated);
  $('loginBox').classList.toggle('hide',ok);
  $('adminBox').classList.toggle('hide',!ok);
  $('logoutBtn').classList.toggle('hide',!ok);
  if(ok){
    await poll(true);
    renderAdminNodes();renderAdminMons();
    const sr=await api('/api/v1/admin/settings');
    if(sr.ok&&sr.data){
      $('sTitle').value=sr.data.site_title||'Edge Pulse';
      $('sPublic').value=String(sr.data.public_dashboard!==false);
      $('sThresh').value=sr.data.offline_threshold_s||180;
      $('sCpuThr').value=sr.data.cpu_alert_threshold??0;
      $('sRamThr').value=sr.data.ram_alert_threshold??0;
      $('sDiskThr').value=sr.data.disk_alert_threshold??0;
      $('sSustain').value=sr.data.alert_sustain_samples??2;
      $('sTgTok').value=sr.data.telegram_bot_token||'';
      $('sTgChat').value=sr.data.telegram_chat_id||'';
      $('sWebhook').value=sr.data.alert_webhook_url||'';
    }
  }
}

$('viewBtn').onclick=()=>{view=view==='cards'?'table':'cards';localStorage.setItem('ep_view',view);$('viewBtn').textContent=view==='cards'?'Table':'Cards';render()};
$('viewBtn').textContent=view==='cards'?'Table':'Cards';
$('themeBtn').onclick=()=>applyTheme(document.documentElement.getAttribute('data-theme')==='dark'?'light':'dark');
$('refreshBtn').onclick=()=>poll(true);
$('adminBtn').onclick=openAdmin;
$('closeDetail').onclick=()=>$('detailModal').classList.remove('open');
$('closeAdmin').onclick=()=>$('adminModal').classList.remove('open');
$('searchInp').oninput=e=>{query=e.target.value;render()};
$('groupTabs').onclick=e=>{const g=e.target.dataset?.g;if(g){group=g;render()}};
$('rangeTabs').onclick=e=>{const r=e.target.dataset?.r;if(r&&curId){curRange=r;openDetail(curId,curKind)}};
$('content').onclick=e=>{const el=e.target.closest('[data-id]');if(el)openDetail(el.dataset.id,'node')};
$('monSec').onclick=e=>{const el=e.target.closest('[data-mid]');if(el)openDetail(el.dataset.mid,'monitor')};

$('loginBtn').onclick=async()=>{
  const r=await api('/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:$('loginPass').value})});
  if(!r.ok){$('loginMsg').textContent=r.data?.error||'Invalid password';$('loginMsg').classList.remove('hide');return}
  $('loginMsg').classList.add('hide');$('loginPass').value='';openAdmin();
};
$('logoutBtn').onclick=async()=>{await api('/api/v1/auth/logout',{method:'POST'});$('adminModal').classList.remove('open');poll(true)};

document.querySelectorAll('[data-atab]').forEach(b=>b.onclick=()=>{
  document.querySelectorAll('[data-atab]').forEach(x=>x.classList.remove('on'));
  b.classList.add('on');
  const t=b.dataset.atab;
  $('aNodesTab').classList.toggle('hide',t!=='nodes');
  $('aMonitorsTab').classList.toggle('hide',t!=='monitors');
  $('aSettingsTab').classList.toggle('hide',t!=='settings');
});

document.querySelectorAll('[data-os]').forEach(b=>b.onclick=()=>{
  document.querySelectorAll('[data-os]').forEach(x=>x.classList.remove('on'));
  b.classList.add('on');curOs=b.dataset.os;
  if(curToken)$('revCmd').textContent=buildCmd(curToken,curOs);
});

$('copyCmdBtn').onclick=()=>navigator.clipboard?.writeText($('revCmd').textContent);

$('addNodeForm').onsubmit=async e=>{
  e.preventDefault();
  const r=await api('/api/v1/admin/nodes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    name:$('nName').value,group_name:$('nGroup').value,region:$('nRegion').value,
    report_interval_s:Number($('nInterval').value||60),ping_targets:$('nTargets').value,is_public:$('nPub').value==='1'
  })});
  if(r.ok&&r.data?.token){showToken(r.data.token);$('addNodeForm').reset();$('nGroup').value='Default';$('nInterval').value='60';await poll(true)}
};

$('adminNodesList').onclick=async e=>{
  const rot=e.target.dataset?.rot,del=e.target.dataset?.del;
  if(rot){const r=await api('/api/v1/admin/nodes/'+encodeURIComponent(rot)+'/rotate-token',{method:'POST'});if(r.ok&&r.data?.token){showToken(r.data.token);await poll(true)}}
  if(del&&confirm('Delete node '+del+'?')){await api('/api/v1/admin/nodes/'+encodeURIComponent(del),{method:'DELETE'});await poll(true)}
};

$('addMonForm').onsubmit=async e=>{
  e.preventDefault();
  const r=await api('/api/v1/admin/monitors',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    name:$('mName').value,url:$('mUrl').value,method:$('mMethod').value,expected_status:Number($('mCode').value||0),
    keyword:$('mKw').value,interval_s:Number($('mInt').value||120),fail_threshold:Number($('mFail').value||1),is_public:$('mPub').value==='1'
  })});
  $('monMsg').textContent=r.ok?'Monitor created.':(r.data?.error||'Create failed');$('monMsg').classList.remove('hide');
  if(r.ok){$('addMonForm').reset();$('mCode').value='200';$('mInt').value='120';$('mFail').value='1';await poll(true)}
};

$('adminMonsList').onclick=async e=>{
  const chk=e.target.dataset?.mchk,del=e.target.dataset?.mdel;
  if(chk){const r=await api('/api/v1/admin/monitors/'+encodeURIComponent(chk)+'/check',{method:'POST'});$('monMsg').textContent=r.ok?'Checked: '+(r.data?.check?.ok?'UP':'DOWN ('+(r.data?.check?.error||r.data?.check?.status_code)+')'):'Check failed';$('monMsg').classList.remove('hide');await poll(true)}
  if(del&&confirm('Delete monitor '+del+'?')){await api('/api/v1/admin/monitors/'+encodeURIComponent(del),{method:'DELETE'});await poll(true)}
};

$('settingsForm').onsubmit=async e=>{
  e.preventDefault();
  const r=await api('/api/v1/admin/settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    site_title:$('sTitle').value,public_dashboard:$('sPublic').value==='true',
    offline_threshold_s:Number($('sThresh').value||180),
    cpu_alert_threshold:Number($('sCpuThr').value||0),ram_alert_threshold:Number($('sRamThr').value||0),
    disk_alert_threshold:Number($('sDiskThr').value||0),alert_sustain_samples:Number($('sSustain').value||2),
    telegram_bot_token:$('sTgTok').value,telegram_chat_id:$('sTgChat').value,alert_webhook_url:$('sWebhook').value
  })});
  $('settingsMsg').textContent=r.ok?'Settings saved.':'Save failed';$('settingsMsg').classList.remove('hide');poll(true);
};

$('testAlertBtn').onclick=async()=>{
  const r=await api('/api/v1/admin/alerts/test',{method:'POST'});
  $('settingsMsg').textContent=r.ok?'Sent: '+(r.data?.sent?.join(', ')||'none')+(r.data?.errors?.length?' | Errors: '+r.data.errors.join(', '):''):'Failed';
  $('settingsMsg').classList.remove('hide');
};

poll(true);schedule();
</script>
</body>
</html>`.replace(/\n[ \t]+/g, '\n').replace(/\n{2,}/g, '\n');
}
