const { EventEmitter } = require('events');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const win32 = require('./win32.cjs');

const execFileAsync = (file, args, options = {}) =>
  new Promise((resolve) => {
    execFile(
      file,
      args,
      { windowsHide: true, timeout: 12000, maxBuffer: 8 * 1024 * 1024, ...options },
      (error, stdout, stderr) => resolve({ error, stdout: stdout || '', stderr: stderr || '' })
    );
  });

const lowerSet = (arr) =>
  new Set((arr || []).map((x) => String(x).trim().toLowerCase()).filter(Boolean));

const AGENT_PROCESS_RE =
  /^(wrdlv\d*|sdhelper\d*|tsec\w*|tsd\w*|ipg\w*|ocular\w*|360edr\w*|360epp\w*|360tray|360qbus|360safe|360sd|360rp|360net\w*|360anti\w*|360cactus\w*|360screen\w*|360box\w*|360dc\w*|zhu\w*|svctrl\w*|cpsc|cysc|remotecptip|udisktoolui)$/i;

class MonitorEngine extends EventEmitter {
  constructor({ logFile, settings, loadHistory = true }) {
    super();
    this.logFile = logFile;
    this.logBytes = 0;
    try {
      this.logBytes = fs.statSync(logFile).size;
    } catch {}
    this.logDirReady = false;
    this.settings = settings;
    this.maxEvents = 600;
    this.events = [];
    this.counter = 0;
    this.timers = [];
    this.busy = {};
    this.lastErrorAt = {};
    this.lastStateSig = '';
    this.paused = false;
    this.prevProcessMap = null;
    this.prevConnections = null;
    this.prevServices = null;
    this.prevDrivers = null;
    this.prevListening = null;
    this.state = {
      running: true,
      startedAt: new Date().toISOString(),
      lastHeartbeat: null,
      processCount: 0,
      connections: [],
      services: {},
      drivers: {},
      highProcessesRunning: [],
      agentProcessesRunning: [],
      lastError: null
    };
    this.applySettings(settings);
    if (loadHistory) this.loadHistory();
  }

  applySettings(settings) {
    this.settings = settings;
    this.highSet = lowerSet(settings.highProcesses);
    this.agentSet = lowerSet(settings.agentProcesses);
    this.watchSet = new Set([...this.highSet, ...this.agentSet]);
    this.endpoints = (settings.managementEndpoints || []).map((e) => ({
      address: String(e.address || '').trim(),
      port: Number(e.port)
    }));
  }

  loadHistory() {
    try {
      const text = fs.readFileSync(this.logFile, 'utf8');
      const lines = text.split(/\r?\n/).filter(Boolean).slice(-this.maxEvents);
      for (const line of lines) {
        try {
          const ev = this.convertLegacyEvent(JSON.parse(line));
          if (ev) this.events.push(ev);
        } catch {}
      }
    } catch {}
  }

  convertLegacyEvent(ev) {
    if (!ev || !ev.time) return null;
    if (ev.type === 'registry_change' || ev.type === 'agent_file_change' || ev.type === 'agent_component_change') {
      return null;
    }
    const msg = ev.message || '';
    let m;
    if (msg === 'AgentWatch started') {
      ev.message = 'AgentWatch 上线，开始替你看家';
    } else if (msg === 'AgentWatch alive') {
      ev.message = 'AgentWatch 还在值班，一切正常';
    } else if ((m = msg.match(/^进程启动: (.+?) \(PID (\d+)\)$/))) {
      ev.message =
        ev.severity === 'high'
          ? `有动静：${m[1]}（PID ${m[2]}）启动了，留意一下`
          : `${m[1]}（PID ${m[2]}）上线了`;
    } else if ((m = msg.match(/^进程退出: (.+?) \(PID (\d+)\)$/))) {
      ev.message = `${m[1]}（PID ${m[2]}）退场了`;
    } else if ((m = msg.match(/^新连接: (.+?)\((\d+)\) -> (.+):(\d+)$/))) {
      const isMgmt = ev.management === true || this.isManagementEndpoint(m[3], Number(m[4]));
      ev.message =
        ev.severity === 'high'
          ? `留意：${m[1]}（${m[2]}）连上了 ${m[3]}:${m[4]}`
          : `${m[1]}（${m[2]}）连上了${isMgmt ? ' 管理服务器 ' : ' '}${m[3]}:${m[4]}`;
    } else if ((m = msg.match(/^服务出现: (.+?) \[(.+)\]$/))) {
      ev.message = `服务 ${m[1]} 上线了（${m[2]}）`;
    } else if ((m = msg.match(/^服务变化: (.+?) \[(.+?)\] -> \[(.+?)\]$/))) {
      ev.message = `服务 ${m[1]} 状态换了：${m[2]} → ${m[3]}`;
    } else if (msg.startsWith('服务消失: ')) {
      ev.message = `${msg.replace('服务消失: ', '服务 ')} 不见了`;
    } else if ((m = msg.match(/^驱动出现: (.+?) \[(.+)\]$/))) {
      ev.message = `驱动 ${m[1]} 上线了（${m[2]}）`;
    } else if ((m = msg.match(/^驱动变化: (.+?) \[(.+?)\] -> \[(.+?)\]$/))) {
      ev.message = `驱动 ${m[1]} 状态换了：${m[2]} → ${m[3]}`;
    } else if (msg.startsWith('驱动消失: ')) {
      ev.message = `${msg.replace('驱动消失: ', '驱动 ')} 不见了`;
    } else if (msg.startsWith('测试提醒：')) {
      ev.message = msg.replace('测试提醒：', '测试一下：');
    }
    if (!ev.id) ev.id = ['history', ev.time, ev.type, ev.message, ev.process || '', ev.pid || ''].join('|');
    return ev;
  }

  getEvents() {
    return this.events.slice();
  }

  getSnapshot() {
    return { ...this.state, paused: this.paused };
  }

  emitState() {
    const snap = this.getSnapshot();
    const sig = JSON.stringify(snap);
    if (sig === this.lastStateSig) return;
    this.lastStateSig = sig;
    this.emit('state', snap);
  }

  isManagementEndpoint(remote, port) {
    const norm = String(remote || '').replace(/^::ffff:/i, '');
    return this.endpoints.some((e) => e.address === norm && Number(e.port) === Number(port));
  }

  recordEvent(type, severity, message, data = {}) {
    const ev = {
      id: `${Date.now()}-${this.counter++}`,
      time: new Date().toISOString(),
      type,
      severity,
      message,
      ...data
    };
    this.events.push(ev);
    if (this.events.length > this.maxEvents) this.events.splice(0, this.events.length - this.maxEvents);
    this.appendLog(ev);
    this.emit('event', ev);
    return ev;
  }

  appendLog(ev) {
    try {
      if (!this.logDirReady) {
        fs.mkdirSync(path.dirname(this.logFile), { recursive: true });
        this.logDirReady = true;
      }
      const line = `${JSON.stringify(ev)}\n`;
      fs.appendFileSync(this.logFile, line, 'utf8');
      this.logBytes += Buffer.byteLength(line);
      if (this.logBytes > 10 * 1024 * 1024) this.rotateLog();
    } catch (e) {
      this.lastErrorAt.log = Date.now();
      this.emit('log-error', e);
    }
  }

  rotateLog() {
    try {
      const dir = path.dirname(this.logFile);
      const base = path.basename(this.logFile, '.jsonl');
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      fs.renameSync(this.logFile, path.join(dir, `${base}-${stamp}.jsonl`));
      this.logBytes = 0;
      const old = fs
        .readdirSync(dir)
        .filter((f) => f.startsWith(`${base}-`) && f.endsWith('.jsonl'))
        .sort();
      while (old.length > 5) {
        const f = old.shift();
        try { fs.unlinkSync(path.join(dir, f)); } catch {}
      }
    } catch {}
  }

  reportError(source, error) {
    const now = Date.now();
    if (now - (this.lastErrorAt[source] || 0) < 60000) return;
    this.lastErrorAt[source] = now;
    const msg = error && error.message ? error.message : String(error);
    this.state.lastError = `${source}: ${msg}`;
    this.recordEvent('error', 'error', `${source} 查询卡了一下：${msg}`, { source });
    this.emitState();
  }

  async runPowerShell(command, options = {}) {
    return execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], options);
  }

  async getProcessDetails(pid) {
    try {
      const { stdout } = await this.runPowerShell(
        `[Console]::OutputEncoding=[Text.Encoding]::UTF8; $p=Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}" -ErrorAction SilentlyContinue; if($p){ [pscustomobject]@{ path=$p.ExecutablePath; cmd=$p.CommandLine } | ConvertTo-Json -Compress }`,
        { timeout: 5000 }
      );
      const text = stdout.trim();
      if (!text) return { path: '', commandLine: '' };
      const parsed = JSON.parse(text);
      return { path: parsed.path || '', commandLine: parsed.cmd || '' };
    } catch {
      return { path: '', commandLine: '' };
    }
  }

  async pollProcesses() {
    let now;
    const nativeProcs = win32.available ? win32.listProcesses() : null;
    if (nativeProcs) {
      now = nativeProcs;
    } else {
      const { error, stdout } = await execFileAsync('tasklist.exe', ['/FO', 'CSV', '/NH']);
      if (error && !stdout) throw error;
      now = new Map();
      for (const line of stdout.split(/\r?\n/)) {
        const m = line.match(/^"([^"]+)","(\d+)"/);
        if (!m) continue;
        now.set(Number(m[2]), win32.stripExe(m[1]));
      }
    }
    const first = !this.prevProcessMap;
    if (!first) {
      for (const [pid, name] of now) {
        if (this.prevProcessMap.has(pid)) continue;
        const low = name.toLowerCase();
        if (!this.watchSet.has(low)) {
          if (AGENT_PROCESS_RE.test(low)) {
            const details = await this.getProcessDetails(pid);
            this.recordEvent(
              'agent_process',
              'info',
              `发现新的 TEC/360 相关进程：${name}.exe（PID ${pid}）`,
              { process: name, pid, path: details.path, commandLine: details.commandLine }
            );
          }
          continue;
        }
        const isHigh = this.highSet.has(low);
        const details = await this.getProcessDetails(pid);
        this.recordEvent(
          'process_start',
          isHigh ? 'high' : 'info',
          isHigh
            ? `有动静：${name}.exe（PID ${pid}）启动了，留意一下`
            : `${name}.exe（PID ${pid}）上线了`,
          {
            process: name,
            pid,
            path: details.path,
            commandLine: details.commandLine,
            highRisk: isHigh
          }
        );
      }
      for (const [pid, name] of this.prevProcessMap) {
        if (now.has(pid)) continue;
        const low = name.toLowerCase();
        if (!this.watchSet.has(low)) continue;
        this.recordEvent('process_exit', 'info', `${name}.exe（PID ${pid}）退场了`, {
          process: name,
          pid
        });
      }
    }
    this.prevProcessMap = now;
    const high = new Set();
    const agent = new Set();
    for (const name of now.values()) {
      const low = name.toLowerCase();
      if (this.highSet.has(low)) high.add(name);
      else if (this.agentSet.has(low)) agent.add(name);
    }
    this.state.processCount = now.size;
    this.state.highProcessesRunning = [...high].sort();
    this.state.agentProcessesRunning = [...agent].sort();
    this.emitState();
  }

  async pollNetwork() {
    const procMap = this.prevProcessMap || new Map();
    const connections = new Map();
    const listening = new Map();
    const addListening = (pid, address, port) => {
      const name = procMap.get(pid) || '';
      if (!this.watchSet.has(name.toLowerCase())) return;
      listening.set(`${pid}|${port}`, { pid, process: name, address, port });
    };
    const addConnection = (pid, localPort, remote, port) => {
      const name = procMap.get(pid) || '';
      const isMgmt = this.isManagementEndpoint(remote, port);
      const isWatched = this.watchSet.has(name.toLowerCase());
      const inbound = listening.has(`${pid}|${localPort}`) && !/^(127\.|::1$)/.test(remote);
      if (!isMgmt && !isWatched && !inbound) return;
      const key = `${pid}|${remote}|${port}|${localPort}|${inbound ? 'in' : 'out'}`;
      connections.set(key, {
        pid,
        process: name || 'unknown',
        remote,
        port,
        localPort,
        management: isMgmt,
        inbound
      });
    };
    const tcp = win32.available ? win32.listTcp() : null;
    if (tcp) {
      for (const row of tcp.listening) addListening(row.pid, row.localAddress, row.localPort);
      for (const row of tcp.established) addConnection(row.pid, row.localPort, row.remoteAddress, row.remotePort);
    } else {
      const { error, stdout } = await execFileAsync('netstat.exe', ['-ano']);
      if (error && !stdout) throw error;
      const listenRows = [];
      const establishedRows = [];
      const splitAddr = (text) => {
        const m = text.match(/^\[(.+)\]:(\d+)$/) || text.match(/^(.+):(\d+)$/);
        return m ? { address: m[1], port: Number(m[2]) } : null;
      };
      for (const line of stdout.split(/\r?\n/)) {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 5 || parts[0].toUpperCase() !== 'TCP') continue;
        const state = parts[3].toUpperCase();
        const local = splitAddr(parts[1]);
        if (!local) continue;
        const pid = Number(parts[4]);
        if (state === 'LISTENING') {
          listenRows.push({ pid, localAddress: local.address, localPort: local.port });
        } else if (state === 'ESTABLISHED') {
          const foreign = splitAddr(parts[2]);
          if (foreign) establishedRows.push({ pid, localPort: local.port, remote: foreign.address, port: foreign.port });
        }
      }
      for (const row of listenRows) addListening(row.pid, row.localAddress, row.localPort);
      for (const row of establishedRows) addConnection(row.pid, row.localPort, row.remote, row.port);
    }

    if (this.prevListening) {
      for (const [key, item] of listening) {
        if (this.prevListening.has(key)) continue;
        const isHigh = this.highSet.has(String(item.process).toLowerCase());
        this.recordEvent(
          'listening_port',
          isHigh ? 'high' : 'medium',
          `${item.process}（PID ${item.pid}）打开了监听端口 ${item.address}:${item.port}`,
          { process: item.process, pid: item.pid, address: item.address, port: item.port }
        );
      }
      for (const [key, prev] of this.prevListening) {
        if (listening.has(key)) continue;
        this.recordEvent('listening_port_closed', 'info', `${prev.process}（PID ${prev.pid}）关闭了监听端口 ${prev.port}`, {
          process: prev.process,
          pid: prev.pid,
          port: prev.port
        });
      }
    }
    this.prevListening = listening;

    const first = !this.prevConnections;
    if (!first) {
      for (const [key, conn] of connections) {
        if (this.prevConnections.has(key)) continue;
        const procName = procMap.get(conn.pid) || conn.process;
        const low = procName.toLowerCase();
        const isHigh = this.highSet.has(low);
        let sev;
        let message;
        if (conn.inbound) {
          sev = isHigh ? 'high' : 'medium';
          message = `有人从 ${conn.remote}:${conn.port} 连进了 ${procName}（PID ${conn.pid}，本地端口 ${conn.localPort}）`;
        } else if (isHigh) {
          sev = 'high';
          message = `留意：${procName}（${conn.pid}）连上了 ${conn.remote}:${conn.port}`;
        } else if (conn.management) {
          sev = 'medium';
          message = `${procName}（${conn.pid}）连上了 管理服务器 ${conn.remote}:${conn.port}`;
        } else {
          sev = 'info';
          message = `${procName}（${conn.pid}）连上了 ${conn.remote}:${conn.port}`;
        }
        this.recordEvent('network_connect', sev, message, {
          process: procName,
          pid: conn.pid,
          remote: conn.remote,
          port: conn.port,
          localPort: conn.localPort,
          management: conn.management,
          inbound: conn.inbound
        });
      }
    }
    this.prevConnections = connections;
    this.state.connections = [...connections.values()].sort(
      (a, b) =>
        Number(b.inbound) - Number(a.inbound) ||
        Number(b.management) - Number(a.management) ||
        a.process.localeCompare(b.process)
    );
    this.emitState();
  }

  async pollServices() {
    const services = (this.settings.services || []).filter((n) => /^[A-Za-z0-9_.\-]+$/.test(n));
    const drivers = (this.settings.drivers || []).filter((n) => /^[A-Za-z0-9_.\-]+$/.test(n));
    if (!services.length && !drivers.length) return;
    const svcFilter = services.map((n) => `Name='${n}'`).join(' OR ');
    const drvFilter = drivers.map((n) => `Name='${n}'`).join(' OR ');
    const cmd = [
      svcFilter
        ? `$svc = @(Get-CimInstance Win32_Service -Filter "${svcFilter}" -ErrorAction SilentlyContinue | Select-Object Name,State,StartMode)`
        : '$svc = @()',
      drvFilter
        ? `$drv = @(Get-CimInstance Win32_SystemDriver -Filter "${drvFilter}" -ErrorAction SilentlyContinue | Select-Object Name,State,StartMode)`
        : '$drv = @()',
      '[pscustomobject]@{ services = $svc; drivers = $drv } | ConvertTo-Json -Compress -Depth 4'
    ].join('; ');
    const { error, stdout } = await this.runPowerShell(cmd);
    if (error && !stdout) throw error;
    let parsed = {};
    try {
      parsed = JSON.parse(stdout.trim() || '{}');
    } catch (e) {
      throw new Error(`解析服务状态失败: ${e.message}`);
    }
    const toList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
    const toMap = (list) => {
      const map = new Map();
      for (const item of toList(list)) {
        if (!item || !item.Name) continue;
        map.set(String(item.Name).toLowerCase(), {
          name: String(item.Name),
          state: String(item.State || ''),
          startMode: String(item.StartMode || '')
        });
      }
      return map;
    };
    const svcMap = toMap(parsed.services);
    const drvMap = toMap(parsed.drivers);
    const diffMap = (prev, cur, type, noun, field) => {
      if (!prev) return;
      for (const [key, item] of cur) {
        const before = prev.get(key);
        if (!before) {
          this.recordEvent(type, 'info', `${noun} ${item.name} 上线了（${item.state}）`, {
            [field]: item.name,
            state: item.state
          });
        } else if (before.state !== item.state || before.startMode !== item.startMode) {
          this.recordEvent(
            type,
            'info',
            `${noun} ${item.name} 状态换了：${before.state}|${before.startMode} → ${item.state}|${item.startMode}`,
            {
              [field]: item.name,
              old: `${before.state}|${before.startMode}`,
              new: `${item.state}|${item.startMode}`
            }
          );
        }
      }
      for (const [key, before] of prev) {
        if (!cur.has(key)) {
          this.recordEvent(type, 'info', `${noun} ${before.name} 不见了`, {
            [field]: before.name,
            old: `${before.state}|${before.startMode}`
          });
        }
      }
    };
    diffMap(this.prevServices, svcMap, 'service_change', '服务', 'service');
    diffMap(this.prevDrivers, drvMap, 'driver_change', '驱动', 'driver');
    this.prevServices = svcMap;
    this.prevDrivers = drvMap;
    const toDisplay = (map) =>
      Object.fromEntries([...map.values()].map((item) => [item.name, `${item.state} · ${item.startMode}`]));
    this.state.services = toDisplay(svcMap);
    this.state.drivers = toDisplay(drvMap);
    this.emitState();
  }

  logBaseline() {
    const mgmt = (this.state.connections || [])
      .filter((c) => c.management)
      .map((c) => `${c.process}(${c.pid}) -> ${c.remote}:${c.port}`);
    this.recordEvent('baseline', 'info', 'AgentWatch 上线，开始替你看家', {
      processes: this.state.processCount,
      relevantConnections: (this.prevConnections || new Map()).size,
      managementConnections: mgmt,
      highProcesses: this.state.highProcessesRunning,
      services: Object.keys(this.state.services || {}).length,
      drivers: Object.keys(this.state.drivers || {}).length,
      nativeApi: win32.available
    });
  }

  async guard(source, fn) {
    if (this.busy[source]) return;
    this.busy[source] = true;
    try {
      await fn();
    } catch (e) {
      this.reportError(source, e);
    } finally {
      this.busy[source] = false;
    }
  }

  startLoops() {
    this.stopLoops();
    const add = (fn, ms) => {
      const t = setInterval(fn, ms);
      this.timers.push(t);
    };
    add(
      () => this.guard('process', () => this.pollProcesses()),
      Math.max(500, Number(this.settings.processIntervalMs) || 1000)
    );
    add(
      () => this.guard('network', () => this.pollNetwork()),
      Math.max(1000, Number(this.settings.networkIntervalMs) || 2000)
    );
    add(
      () => this.guard('services', () => this.pollServices()),
      Math.max(3000, Number(this.settings.serviceIntervalMs) || 30000)
    );
    add(() => {
      const now = new Date().toISOString();
      this.state.lastHeartbeat = now;
      this.recordEvent('heartbeat', 'info', 'AgentWatch 还在值班，一切正常', {
        processes: this.state.processCount,
        relevantConnections: this.state.connections.length
      });
      this.emitState();
    }, Math.max(15000, Number(this.settings.heartbeatIntervalMs) || 60000));
  }

  stopLoops() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  async start() {
    this.paused = false;
    this.prevProcessMap = null;
    this.prevConnections = null;
    this.prevServices = null;
    this.prevDrivers = null;
    this.prevListening = null;
    await this.guard('process', () => this.pollProcesses());
    await Promise.all([
      this.guard('network', () => this.pollNetwork()),
      this.guard('services', () => this.pollServices())
    ]);
    this.state.lastHeartbeat = new Date().toISOString();
    this.logBaseline();
    this.startLoops();
    this.emitState();
  }

  pause() {
    this.paused = true;
    this.stopLoops();
    this.emitState();
  }

  async resume() {
    if (!this.paused) return;
    await this.start();
  }

  stop() {
    this.stopLoops();
  }

  async updateSettings(nextSettings) {
    this.applySettings(nextSettings);
    if (this.paused) {
      this.emitState();
      return;
    }
    this.stopLoops();
    await this.start();
  }
}

module.exports = { MonitorEngine };
