export function renderPosixAgentScript(): string {
  return `#!/bin/sh
set -eu

URL="\${EP_URL:-}"
TOKEN="\${EP_TOKEN:-}"
INTERVAL="\${EP_INTERVAL:-60}"
IFACE="\${EP_IFACE:-}"
TARGETS="\${EP_TARGETS:-}"
ONCE=0
AGENT_VERSION="ep-sh/0.3.0"

while [ \$# -gt 0 ]; do
  case "\$1" in
    --url) URL="\${2:-}"; shift 2 ;;
    --url=*) URL="\${1#--url=}"; shift ;;
    --token) TOKEN="\${2:-}"; shift 2 ;;
    --token=*) TOKEN="\${1#--token=}"; shift ;;
    --interval) INTERVAL="\${2:-60}"; shift 2 ;;
    --interval=*) INTERVAL="\${1#--interval=}"; shift ;;
    --iface) IFACE="\${2:-}"; shift 2 ;;
    --iface=*) IFACE="\${1#--iface=}"; shift ;;
    --targets) TARGETS="\${2:-}"; shift 2 ;;
    --targets=*) TARGETS="\${1#--targets=}"; shift ;;
    --once) ONCE=1; shift ;;
    -h|--help)
      echo "Usage: \$0 --url <BASE_URL> --token <TOKEN> [--interval 60] [--iface eth0] [--targets cf=1.1.1.1] [--once]"
      exit 0
      ;;
    *) echo "Unknown argument: \$1" >&2; exit 1 ;;
  esac
done

if [ -z "\$URL" ] || [ -z "\$TOKEN" ]; then
  echo "Error: --url and --token are required" >&2
  exit 1
fi

URL="\${URL%/}"

json_esc() {
  printf '%s' "\$1" | tr '\\r\\n\\t' '   ' | sed 's/\\\\/\\\\\\\\/g; s/"/\\\\"/g'
}

http_post() {
  endpoint="\$1"
  body="\$2"
  if command -v curl >/dev/null 2>&1; then
    printf 'header = "Authorization: Bearer %s"\\n' "\${TOKEN}" | \\
      curl -fsS -m 12 -K - -X POST \\
        -H "Content-Type: application/json" \\
        -d "\$body" \\
        "\$endpoint"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO- -T 12 \\
      --header="Content-Type: application/json" \\
      --header="Authorization: Bearer \${TOKEN}" \\
      --post-data="\$body" \\
      "\$endpoint"
  else
    echo "Error: neither curl nor wget is available" >&2
    return 1
  fi
}

read_net_bytes() {
  os_name="\$1"
  if [ "\$os_name" = "Linux" ] && [ -r /proc/net/dev ]; then
    awk -v iface="\$IFACE" '
      NR > 2 {
        gsub(/:/, " ", \$1)
        dev = \$1
        if (iface != "" && dev != iface) next
        if (iface == "" && (dev == "lo" || dev ~ /^(docker|veth|br-|virbr|tun|tap|wg|zt)/)) next
        rx += \$2
        tx += \$10
      }
      END { printf "%.0f %.0f", rx + 0, tx + 0 }
    ' /proc/net/dev
  elif [ "\$os_name" = "Darwin" ] && command -v netstat >/dev/null 2>&1; then
    netstat -ibn 2>/dev/null | awk '
      NR > 1 && \$1 !~ /^lo/ && \$7 ~ /^[0-9]+$/ && \$10 ~ /^[0-9]+$/ {
        if (!seen[\$1]++) { rx += \$7; tx += \$10 }
      }
      END { printf "%.0f %.0f", rx + 0, tx + 0 }
    '
  else
    echo "0 0"
  fi
}

probe_targets() {
  raw_targets="\$1"
  os_name="\$2"
  if [ -z "\$raw_targets" ] || ! command -v ping >/dev/null 2>&1; then
    echo "[]"
    return
  fi
  out="["
  first=1
  old_ifs="\$IFS"
  IFS=","
  for entry in \$raw_targets; do
    entry=\$(printf '%s' "\$entry" | tr -d ' ')
    [ -z "\$entry" ] && continue
    case "\$entry" in
      *=*)
        p_name="\${entry%%=*}"
        p_host="\${entry#*=}"
        ;;
      *)
        p_name="\$entry"
        p_host="\$entry"
        ;;
    esac
    p_host="\${p_host%%:*}"
    if [ "\$os_name" = "Darwin" ]; then
      p_out=\$(ping -c 1 -t 2 "\$p_host" 2>/dev/null || true)
    else
      p_out=\$(ping -c 1 -W 2 "\$p_host" 2>/dev/null || true)
    fi
    p_ms=\$(printf '%s\\n' "\$p_out" | awk -F'time=' 'NF>1 {split(\$2,a," "); gsub(/[^0-9.]/,"",a[1]); if(a[1] ~ /^[0-9]+(\\.[0-9]+)?$/) print a[1]; exit}')
    if [ -n "\$p_ms" ]; then
      ms_val="\$p_ms"
    else
      ms_val="null"
    fi
    if [ "\$first" -eq 0 ]; then
      out="\${out},"
    fi
    first=0
    out="\${out}{\\"name\\":\\"\$(json_esc "\$p_name")\\",\\"target\\":\\"\$(json_esc "\$p_host")\\",\\"ms\\":\${ms_val}}"
  done
  IFS="\$old_ifs"
  echo "\${out}]"
}

collect_and_send() {
  os_name=\$(uname -s 2>/dev/null || echo "Linux")
  arch=\$(uname -m 2>/dev/null || echo "unknown")
  kernel=\$(uname -r 2>/dev/null || echo "unknown")
  os_pretty="\$os_name"
  cpu_model=""
  cpu_cores=1
  cpu_pct="0"
  ram_total="0"
  ram_used="0"
  swap_total="0"
  swap_used="0"
  load1="0"
  load5="0"
  load15="0"
  uptime_s="0"
  tcp_conn="0"
  procs="1"
  rx_bps="0"
  tx_bps="0"
  rx_bytes="0"
  tx_bytes="0"

  if [ "\$os_name" = "Linux" ]; then
    if [ -r /etc/os-release ]; then
      os_pretty=\$(awk -F= '/^PRETTY_NAME=/{gsub(/"/, "", \$2); print \$2; exit}' /etc/os-release 2>/dev/null || echo "Linux")
    fi
    if [ -r /proc/cpuinfo ]; then
      cpu_model=\$(awk -F: '/^(model name|Hardware|Processor)/{gsub(/^[ \\t]+/, "", \$2); print \$2; exit}' /proc/cpuinfo 2>/dev/null || true)
      cpu_cores=\$(awk '/^processor/{c++} END{print (c>0?c:1)}' /proc/cpuinfo 2>/dev/null || echo 1)
    fi

    stat1=\$(awk '/^cpu /{print \$2,\$3,\$4,\$5,\$6,\$7,\$8,\$9; exit}' /proc/stat 2>/dev/null || echo "0 0 0 1 0 0 0 0")
    net1=\$(read_net_bytes "Linux")
    sleep 1
    stat2=\$(awk '/^cpu /{print \$2,\$3,\$4,\$5,\$6,\$7,\$8,\$9; exit}' /proc/stat 2>/dev/null || echo "0 0 0 1 0 0 0 0")
    net2=\$(read_net_bytes "Linux")

    cpu_pct=\$(awk -v s1="\$stat1" -v s2="\$stat2" 'BEGIN{
      split(s1,a," "); split(s2,b," ");
      t1=a[1]+a[2]+a[3]+a[4]+a[5]+a[6]+a[7]+a[8];
      t2=b[1]+b[2]+b[3]+b[4]+b[5]+b[6]+b[7]+b[8];
      i1=a[4]+a[5]; i2=b[4]+b[5];
      dt=t2-t1; di=i2-i1;
      if (dt <= 0) printf "0";
      else printf "%.2f", ((dt - di) / dt) * 100;
    }')

    rx1=\${net1%% *}; tx1=\${net1#* }
    rx2=\${net2%% *}; tx2=\${net2#* }
    rx_bytes="\$rx2"
    tx_bytes="\$tx2"
    rx_bps=\$(awk -v a="\$rx1" -v b="\$rx2" 'BEGIN{d=b-a; printf "%.0f", (d>0?d:0)}')
    tx_bps=\$(awk -v a="\$tx1" -v b="\$tx2" 'BEGIN{d=b-a; printf "%.0f", (d>0?d:0)}')

    if [ -r /proc/meminfo ]; then
      mem_vals=\$(awk '
        /MemTotal:/ {mt=\$2}
        /MemAvailable:/ {ma=\$2}
        /MemFree:/ {mf=\$2}
        /Buffers:/ {mb=\$2}
        /^Cached:/ {mc=\$2}
        /SwapTotal:/ {st=\$2}
        /SwapFree:/ {sf=\$2}
        END {
          avail = (ma > 0 ? ma : mf + mb + mc);
          used = mt - avail; if (used < 0) used = 0;
          sused = st - sf; if (sused < 0) sused = 0;
          printf "%.2f %.2f %.2f %.2f", mt/1024, used/1024, st/1024, sused/1024;
        }
      ' /proc/meminfo)
      set -- \$mem_vals
      ram_total="\$1"; ram_used="\$2"; swap_total="\$3"; swap_used="\$4"
    fi

    if [ -r /proc/loadavg ]; then
      read -r load1 load5 load15 _rest < /proc/loadavg || true
    fi
    if [ -r /proc/uptime ]; then
      uptime_s=\$(awk '{printf "%.0f", \$1}' /proc/uptime 2>/dev/null || echo 0)
    fi
    if [ -r /proc/net/tcp ]; then
      tcp_conn=\$(awk 'NR>1{c++} END{print c+0}' /proc/net/tcp /proc/net/tcp6 2>/dev/null || echo 0)
    fi
    procs=\$(ls -d /proc/[0-9]* 2>/dev/null | wc -l | tr -d ' ')
  else
    os_pretty="macOS \$(sw_vers -productVersion 2>/dev/null || echo "")"
    cpu_cores=\$(sysctl -n hw.ncpu 2>/dev/null || echo 1)
    cpu_model=\$(sysctl -n machdep.cpu.brand_string 2>/dev/null || echo "Apple Silicon")
    net1=\$(read_net_bytes "Darwin")
    sleep 1
    net2=\$(read_net_bytes "Darwin")
    rx1=\${net1%% *}; tx1=\${net1#* }
    rx2=\${net2%% *}; tx2=\${net2#* }
    rx_bytes="\$rx2"; tx_bytes="\$tx2"
    rx_bps=\$(awk -v a="\$rx1" -v b="\$rx2" 'BEGIN{d=b-a; printf "%.0f", (d>0?d:0)}')
    tx_bps=\$(awk -v a="\$tx1" -v b="\$tx2" 'BEGIN{d=b-a; printf "%.0f", (d>0?d:0)}')
    load1=\$(sysctl -n vm.loadavg 2>/dev/null | awk '{print \$2+0}' || echo 0)
    cpu_pct=\$(ps -A -o %cpu 2>/dev/null | awk -v c="\$cpu_cores" 'NR>1{s+=\$1} END{v=(c>0?s/c:0); if(v>100)v=100; printf "%.2f", v}')
    ram_total=\$(sysctl -n hw.memsize 2>/dev/null | awk '{printf "%.2f", \$1/1048576}' || echo 0)
    ram_used=\$(vm_stat 2>/dev/null | awk '
      /page size of/ {gsub(/[^0-9]/,"",\$8); ps=\$8}
      /Pages active:/ {gsub(/\\./,"",\$3); a=\$3}
      /Pages wired down:/ {gsub(/\\./,"",\$4); w=\$4}
      END {if(ps==0)ps=4096; printf "%.2f", ((a+w)*ps)/1048576}' || echo 0)
    procs=\$(ps -ax 2>/dev/null | wc -l | tr -d ' ')
  fi

  disk_vals=\$(df -Pk / 2>/dev/null | awk 'NR==2{printf "%.2f %.2f", \$2/1048576, \$3/1048576}' || echo "0 0")
  disk_total="\${disk_vals%% *}"
  disk_used="\${disk_vals#* }"
  probes_json=\$(probe_targets "\$TARGETS" "\$os_name")

  payload=\$(printf '{"cpu":%s,"ram_total_mb":%s,"ram_used_mb":%s,"swap_total_mb":%s,"swap_used_mb":%s,"disk_total_gb":%s,"disk_used_gb":%s,"net_rx_bps":%s,"net_tx_bps":%s,"net_rx_bytes":%s,"net_tx_bytes":%s,"load1":%s,"load5":%s,"load15":%s,"tcp_conn":%s,"procs":%s,"uptime_s":%s,"os":"%s","arch":"%s","kernel":"%s","cpu_model":"%s","cpu_cores":%s,"agent_version":"%s","probes":%s}' \\
    "\$cpu_pct" "\$ram_total" "\$ram_used" "\$swap_total" "\$swap_used" \\
    "\$disk_total" "\$disk_used" "\$rx_bps" "\$tx_bps" "\$rx_bytes" "\$tx_bytes" \\
    "\$load1" "\$load5" "\$load15" "\$tcp_conn" "\$procs" "\$uptime_s" \\
    "\$(json_esc "\$os_pretty")" "\$(json_esc "\$arch")" "\$(json_esc "\$kernel")" \\
    "\$(json_esc "\$cpu_model")" "\$cpu_cores" "\$AGENT_VERSION" "\$probes_json")

  resp=\$(http_post "\${URL}/api/v1/ingest" "\$payload" || true)
  if [ -n "\$resp" ]; then
    srv_interval=\$(printf '%s' "\$resp" | sed -n 's/.*"report_interval_s":\\([0-9][0-9]*\\).*/\\1/p')
    if [ -n "\$srv_interval" ] && [ "\$srv_interval" -ge 10 ] 2>/dev/null; then
      INTERVAL="\$srv_interval"
    fi
    srv_targets=\$(printf '%s' "\$resp" | sed -n 's/.*"ping_targets":"\\([^"]*\\)".*/\\1/p')
    if [ -n "\$srv_targets" ]; then
      TARGETS="\$srv_targets"
    fi
  fi
}

while true; do
  collect_and_send
  if [ "\$ONCE" -eq 1 ]; then
    break
  fi
  sleep_s=\$((INTERVAL - 1))
  if [ "\$sleep_s" -lt 5 ]; then
    sleep_s=5
  fi
  sleep "\$sleep_s"
done
`;
}

const SAFE_ORIGIN_RE = /^https?:\/\/(?:\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(?::\d{1,5})?$/;

export function renderPosixInstallScript(origin: string): string {
  const baseUrl = origin.replace(/\/+$/, '');
  if (!SAFE_ORIGIN_RE.test(baseUrl)) {
    throw new Error('Invalid origin for install script');
  }
  return `#!/bin/sh
set -eu

ACTION="install"
if [ \$# -gt 0 ]; then
  case "\$1" in
    install|uninstall) ACTION="\$1"; shift ;;
  esac
fi

URL="${baseUrl}"
TOKEN=""
INTERVAL="60"
IFACE=""
TARGETS=""

while [ \$# -gt 0 ]; do
  case "\$1" in
    --url) URL="\${2:-}"; shift 2 ;;
    --url=*) URL="\${1#--url=}"; shift ;;
    --token) TOKEN="\${2:-}"; shift 2 ;;
    --token=*) TOKEN="\${1#--token=}"; shift ;;
    --interval) INTERVAL="\${2:-60}"; shift 2 ;;
    --interval=*) INTERVAL="\${1#--interval=}"; shift ;;
    --iface) IFACE="\${2:-}"; shift 2 ;;
    --iface=*) IFACE="\${1#--iface=}"; shift ;;
    --targets) TARGETS="\${2:-}"; shift 2 ;;
    --targets=*) TARGETS="\${1#--targets=}"; shift ;;
    *) echo "Unknown option: \$1" >&2; exit 1 ;;
  esac
done

IS_ROOT=0
if [ "\$(id -u)" -eq 0 ]; then
  IS_ROOT=1
fi

if [ "\$IS_ROOT" -eq 1 ]; then
  BIN_PATH="/usr/local/bin/edge-pulse-agent.sh"
  ENV_FILE="/etc/edge-pulse.env"
else
  mkdir -p "\$HOME/.local/bin" "\$HOME/.config/edge-pulse"
  BIN_PATH="\$HOME/.local/bin/edge-pulse-agent.sh"
  ENV_FILE="\$HOME/.config/edge-pulse/agent.env"
fi

if [ "\$ACTION" = "uninstall" ]; then
  if command -v systemctl >/dev/null 2>&1; then
    if [ "\$IS_ROOT" -eq 1 ]; then
      systemctl disable --now edge-pulse 2>/dev/null || true
      rm -f /etc/systemd/system/edge-pulse.service
      systemctl daemon-reload 2>/dev/null || true
    else
      systemctl --user disable --now edge-pulse 2>/dev/null || true
      rm -f "\$HOME/.config/systemd/user/edge-pulse.service"
      systemctl --user daemon-reload 2>/dev/null || true
    fi
  fi
  if command -v rc-service >/dev/null 2>&1 && [ "\$IS_ROOT" -eq 1 ]; then
    rc-service edge-pulse stop 2>/dev/null || true
    rc-update del edge-pulse default 2>/dev/null || true
    rm -f /etc/init.d/edge-pulse
  fi
  if [ "\$(uname -s)" = "Darwin" ]; then
    launchctl unload "\$HOME/Library/LaunchAgents/io.edgepulse.agent.plist" 2>/dev/null || true
    rm -f "\$HOME/Library/LaunchAgents/io.edgepulse.agent.plist"
  fi
  rm -f "\$BIN_PATH" "\$ENV_FILE"
  echo "edge-pulse agent uninstalled."
  exit 0
fi

if [ -z "\$TOKEN" ]; then
  echo "Error: --token is required" >&2
  exit 1
fi

URL="\${URL%/}"
AGENT_SRC="\${URL}/agent/edge-pulse-agent.sh"

if command -v curl >/dev/null 2>&1; then
  curl -fsSL "\$AGENT_SRC" -o "\$BIN_PATH"
elif command -v wget >/dev/null 2>&1; then
  wget -qO "\$BIN_PATH" "\$AGENT_SRC"
else
  echo "Error: curl or wget is required" >&2
  exit 1
fi
chmod +x "\$BIN_PATH"

{
  printf 'EP_URL=%s\\n' "\$URL"
  printf 'EP_TOKEN=%s\\n' "\$TOKEN"
  printf 'EP_INTERVAL=%s\\n' "\$INTERVAL"
  printf 'EP_IFACE=%s\\n' "\$IFACE"
  printf 'EP_TARGETS=%s\\n' "\$TARGETS"
} > "\$ENV_FILE"
chmod 600 "\$ENV_FILE"

if [ "\$(uname -s)" = "Darwin" ]; then
  PLIST_DIR="\$HOME/Library/LaunchAgents"
  mkdir -p "\$PLIST_DIR"
  cat > "\$PLIST_DIR/io.edgepulse.agent.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>io.edgepulse.agent</string>
  <key>ProgramArguments</key><array><string>/bin/sh</string><string>-c</string><string>. "\$ENV_FILE" && exec "\$BIN_PATH"</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict></plist>
EOF
  launchctl unload "\$PLIST_DIR/io.edgepulse.agent.plist" 2>/dev/null || true
  launchctl load "\$PLIST_DIR/io.edgepulse.agent.plist"
  echo "Installed launchd agent: io.edgepulse.agent"
elif command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  if [ "\$IS_ROOT" -eq 1 ]; then
    cat > /etc/systemd/system/edge-pulse.service <<EOF
[Unit]
Description=Edge Pulse Server Monitor Agent
After=network-online.target

[Service]
Type=simple
EnvironmentFile=\$ENV_FILE
ExecStart=\$BIN_PATH
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
    systemctl daemon-reload
    systemctl enable --now edge-pulse
    echo "Installed systemd service: edge-pulse"
  else
    mkdir -p "\$HOME/.config/systemd/user"
    cat > "\$HOME/.config/systemd/user/edge-pulse.service" <<EOF
[Unit]
Description=Edge Pulse Server Monitor Agent (User)
After=network-online.target

[Service]
Type=simple
EnvironmentFile=\$ENV_FILE
ExecStart=\$BIN_PATH
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
EOF
    systemctl --user daemon-reload
    systemctl --user enable --now edge-pulse
    echo "Installed user systemd service: edge-pulse"
  fi
elif command -v rc-service >/dev/null 2>&1 && [ "\$IS_ROOT" -eq 1 ]; then
  cat > /etc/init.d/edge-pulse <<EOF
#!/sbin/openrc-run
name="edge-pulse"
command="\$BIN_PATH"
command_background="yes"
pidfile="/run/edge-pulse.pid"
start_pre() {
  set -a
  . "\$ENV_FILE"
  set +a
}
EOF
  chmod +x /etc/init.d/edge-pulse
  rc-update add edge-pulse default
  rc-service edge-pulse restart
  echo "Installed OpenRC service: edge-pulse"
elif [ -f /etc/rc.common ] && [ "\$IS_ROOT" -eq 1 ]; then
  cat > /etc/init.d/edge-pulse <<EOF
#!/bin/sh /etc/rc.common
START=95
USE_PROCD=1
start_service() {
  set -a
  . "\$ENV_FILE"
  set +a
  procd_open_instance
  procd_set_param command "$BIN_PATH" --url "\\$EP_URL" --token "\\$EP_TOKEN" --interval "\\$EP_INTERVAL" --iface "\\$EP_IFACE" --targets "\\$EP_TARGETS"
  procd_set_param respawn
  procd_close_instance
}
EOF
  chmod +x /etc/init.d/edge-pulse
  /etc/init.d/edge-pulse enable
  /etc/init.d/edge-pulse restart
  echo "Installed OpenWrt procd service: edge-pulse"
else
  nohup /bin/sh -c '. "$1" && exec "$2"' _ "\$ENV_FILE" "\$BIN_PATH" >/tmp/edge-pulse.log 2>&1 &
  echo "Started edge-pulse background process (PID \$!)."
fi
`;
}
