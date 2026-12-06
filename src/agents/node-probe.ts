const SAFE_ORIGIN_RE = /^https?:\/\/(?:\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(?::\d{1,5})?$/;

export function renderNodeProbeScript(origin: string): string {
  const baseUrl = origin.replace(/\/+$/, '');
  if (!SAFE_ORIGIN_RE.test(baseUrl)) {
    throw new Error('Invalid origin for node probe script');
  }
  return `#!/usr/bin/env node
import os from 'node:os';
import fs from 'node:fs';
import net from 'node:net';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
function getArg(name, fallback = '') {
  const eq = args.find((a) => a.startsWith('--' + name + '='));
  if (eq) return eq.slice(name.length + 3);
  const idx = args.indexOf('--' + name);
  if (idx !== -1 && idx + 1 < args.length) return args[idx + 1];
  return fallback;
}

const url = (getArg('url', process.env.EP_URL || '${baseUrl}')).replace(/\\/+$/, '');
const token = getArg('token', process.env.EP_TOKEN || '');
let interval = Number(getArg('interval', process.env.EP_INTERVAL || '60')) || 60;
let targetsRaw = getArg('targets', process.env.EP_TARGETS || '');
const once = args.includes('--once');

if (!url || !token) {
  console.error('Usage: probe.mjs --url <BASE_URL> --token <TOKEN> [--interval 60] [--targets cf=1.1.1.1:443] [--once]');
  process.exit(1);
}

function readCpuTimes() {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

function readLinuxNetBytes() {
  try {
    const raw = fs.readFileSync('/proc/net/dev', 'utf8');
    let rx = 0;
    let tx = 0;
    for (const line of raw.split('\\n').slice(2)) {
      const parts = line.trim().split(/[:\\s]+/);
      const dev = parts[0] || '';
      if (!dev || dev === 'lo' || /^(docker|veth|br-|virbr|tun|tap|wg)/.test(dev)) continue;
      rx += Number(parts[1] || 0);
      tx += Number(parts[9] || 0);
    }
    return { rx, tx };
  } catch {
    return { rx: 0, tx: 0 };
  }
}

function readDiskRootGb() {
  try {
    if (process.platform === 'win32') return { total: 0, used: 0 };
    const out = execFileSync('df', ['-Pk', '/'], { encoding: 'utf8', timeout: 3000 });
    const cols = out.trim().split('\\n')[1]?.trim().split(/\\s+/) || [];
    const totalKb = Number(cols[1] || 0);
    const usedKb = Number(cols[2] || 0);
    return {
      total: Math.round((totalKb / 1048576) * 100) / 100,
      used: Math.round((usedKb / 1048576) * 100) / 100,
    };
  } catch {
    return { total: 0, used: 0 };
  }
}

function tcpProbe(host, port = 443, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const start = performance.now();
    const socket = net.createConnection({ host, port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok ? Math.round((performance.now() - start) * 100) / 100 : null);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

async function runOnce() {
  const cpu1 = readCpuTimes();
  const net1 = readLinuxNetBytes();
  await new Promise((r) => setTimeout(r, 1000));
  const cpu2 = readCpuTimes();
  const net2 = readLinuxNetBytes();

  const dTotal = cpu2.total - cpu1.total;
  const dIdle = cpu2.idle - cpu1.idle;
  const cpuPct = dTotal > 0 ? Math.round(((dTotal - dIdle) / dTotal) * 10000) / 100 : 0;

  const totalMb = Math.round((os.totalmem() / 1048576) * 100) / 100;
  const usedMb = Math.round(((os.totalmem() - os.freemem()) / 1048576) * 100) / 100;
  const disk = readDiskRootGb();
  const loads = os.loadavg();
  const cpus = os.cpus();

  const probes = [];
  for (const item of targetsRaw.split(',').map((s) => s.trim()).filter(Boolean)) {
    const [rawName, rawHost] = item.includes('=') ? item.split('=', 2) : [item, item];
    const [host, portStr] = (rawHost || item).split(':');
    const ms = await tcpProbe(host, Number(portStr) || 443);
    probes.push({ name: rawName, target: host, ms });
  }

  const body = {
    cpu: cpuPct,
    ram_total_mb: totalMb,
    ram_used_mb: usedMb,
    disk_total_gb: disk.total,
    disk_used_gb: disk.used,
    net_rx_bps: Math.max(0, net2.rx - net1.rx),
    net_tx_bps: Math.max(0, net2.tx - net1.tx),
    net_rx_bytes: net2.rx,
    net_tx_bytes: net2.tx,
    load1: Math.round((loads[0] || 0) * 100) / 100,
    load5: Math.round((loads[1] || 0) * 100) / 100,
    load15: Math.round((loads[2] || 0) * 100) / 100,
    uptime_s: Math.round(os.uptime()),
    os: os.type() + ' ' + os.release(),
    arch: os.arch(),
    kernel: os.release(),
    cpu_model: cpus[0]?.model?.trim() || '',
    cpu_cores: cpus.length,
    agent_version: 'ep-node/0.1.0',
    probes,
  };

  const res = await fetch(url + '/api/v1/ingest', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token,
    },
    body: JSON.stringify(body),
  });
  if (res.ok) {
    const ack = await res.json().catch(() => null);
    if (ack && typeof ack.report_interval_s === 'number' && ack.report_interval_s >= 10) {
      interval = ack.report_interval_s;
    }
    if (ack && typeof ack.ping_targets === 'string' && ack.ping_targets.trim().length > 0) {
      targetsRaw = ack.ping_targets.trim();
    }
  } else {
    throw new Error('Ingest HTTP ' + res.status);
  }
}

do {
  try {
    await runOnce();
  } catch (err) {
    if (once) throw err;
    console.error('[edge-pulse]', err instanceof Error ? err.message : String(err));
  }
  if (once) break;
  await new Promise((r) => setTimeout(r, Math.max(5000, (interval - 1) * 1000)));
} while (true);
`;
}
