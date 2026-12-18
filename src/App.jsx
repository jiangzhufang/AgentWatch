import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  FolderOpen,
  Gauge,
  Info,
  LayoutDashboard,
  List,
  Pause,
  Play,
  Power,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  Shield,
  SlidersHorizontal,
  Terminal,
  Volume2,
  VolumeX,
  Wifi
} from 'lucide-react';

const TYPE_LABELS = {
  process_start: '新进程',
  process_exit: '进程退出',
  network_connect: '新连接',
  service_change: '服务变动',
  driver_change: '驱动变动',
  listening_port: '监听端口',
  listening_port_closed: '监听关闭',
  agent_process: '相关进程',
  heartbeat: '心跳',
  baseline: '开始值守',
  error: '小故障',
  test: '测试'
};

const SEVERITY_LABELS = {
  high: '高风险',
  medium: '提醒',
  info: '信息',
  error: '错误'
};

const SEVERITY_ORDER = ['high', 'medium', 'info', 'error'];

const TEC_ADDRESS = '192.168.0.81';
const SEC_ADDRESS = '192.168.0.20';
const TEC_SERVER = `${TEC_ADDRESS}:8237`;
const SEC_SERVER = `${SEC_ADDRESS}:80/8081`;

const DETAIL_LABELS = {
  process: '进程',
  pid: 'PID',
  path: '路径',
  highRisk: '高风险',
  remote: '远端地址',
  port: '端口',
  management: '管理端点',
  service: '服务',
  driver: '驱动',
  old: '旧状态',
  new: '新状态',
  processes: '进程数',
  relevantConnections: '相关连接数',
  managementConnections: '管理连接',
  highProcesses: '运行中的高风险进程',
  services: '服务数',
  drivers: '驱动数',
  source: '来源',
  state: '状态',
  commandLine: '命令行',
  localPort: '本地端口',
  inbound: '入站',
  address: '监听地址'
};

function formatDetailValue(value) {
  if (Array.isArray(value)) return value.length ? value.join('，') : '无';
  if (value && typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function fmtTime(iso, full = false) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const base = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return full ? `${d.getFullYear()}-${base}` : base;
}

function parseLines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
}

function parseEndpoints(text) {
  return parseLines(text)
    .map((line) => {
      const i = line.lastIndexOf(':');
      if (i <= 0) return null;
      const address = line.slice(0, i).trim();
      const port = Number(line.slice(i + 1).trim());
      if (!address || !Number.isFinite(port) || port <= 0) return null;
      return { address, port };
    })
    .filter(Boolean);
}

function SeverityBadge({ severity }) {
  const label = SEVERITY_LABELS[severity] || severity;
  return <span className={`sev-badge sev-${severity}`}>{label}</span>;
}

function Toggle({ checked, onChange, label, description, icon }) {
  return (
    <label className="toggle-row">
      <div className="toggle-copy">
        <div className="toggle-label">
          {icon}
          <span>{label}</span>
        </div>
        {description && <div className="toggle-desc">{description}</div>}
      </div>
      <button
        type="button"
        className={`switch ${checked ? 'on' : ''}`}
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
      >
        <span className="switch-thumb" />
      </button>
    </label>
  );
}

function StatCard({ icon, label, value, sub, tone = 'cyan' }) {
  return (
    <div className={`stat-card tone-${tone}`}>
      <div className="stat-icon">{icon}</div>
      <div className="stat-body">
        <div className="stat-label">{label}</div>
        <div className="stat-value">{value}</div>
        <div className="stat-sub">{sub}</div>
      </div>
    </div>
  );
}

function AgentCard({ name, subtitle, server, connected, connection, accent }) {
  return (
    <section className={`agent-card accent-${accent}`}>
      <div className="agent-head">
        <div className="agent-title-wrap">
          <div className="agent-icon">
            <Shield size={20} />
          </div>
          <div>
            <h3>{name}</h3>
            <p className="muted small">{subtitle}</p>
          </div>
        </div>
        <span className={`status-pill ${connected ? 'online' : 'offline'}`}>
          <span className="dot" />
          {connected ? '已连接' : '未发现连接'}
        </span>
      </div>
      <div className="agent-server">
        <Terminal size={14} />
        <code>{server}</code>
      </div>
      <div className="agent-foot">
        {connection ? (
          <>
            <span className="mono">{connection.process}({connection.pid})</span>
            <span className="muted small">
              → {connection.remote}:{connection.port}
            </span>
          </>
        ) : (
          <span className="muted small">当前没有到该管理端点的活动连接</span>
        )}
      </div>
    </section>
  );
}

function StateCard({ title, data, emptyText }) {
  const entries = Object.entries(data || {});
  return (
    <section className="card">
      <div className="card-head">
        <h3>{title}</h3>
        <span className="count-pill">{entries.length}</span>
      </div>
      <div className="state-list">
        {entries.map(([name, state]) => (
          <div className="state-row" key={name}>
            <span className="state-name mono">{name}</span>
            <span className={`state-pill ${String(state).startsWith('Running') ? 'on' : 'off'}`}>{state}</span>
          </div>
        ))}
        {entries.length === 0 && <span className="muted small">{emptyText}</span>}
      </div>
    </section>
  );
}

function EventRow({ ev, expanded, read, onToggle }) {
  const { id, time, type, severity, message, ...rest } = ev;
  const extraKeys = Object.keys(rest).filter((k) => rest[k] !== '' && rest[k] !== undefined && rest[k] !== null);
  return (
    <div className={`event-row severity-${severity} ${read ? 'read' : ''}`}>
      <button className="event-head" onClick={onToggle}>
        <span className={`event-dot dot-${severity}`} />
        <span className="event-time">{fmtTime(time)}</span>
        <SeverityBadge severity={severity} />
        <span className="type-pill">{TYPE_LABELS[type] || type}</span>
        <span className="event-message">{message}</span>
        {read && <span className="read-pill">已读</span>}
        <span className="event-chevron">{expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</span>
      </button>
      {expanded && (
        <div className="event-detail">
          <div className="detail-grid">
            {extraKeys.map((key) => (
              <div className="detail-item" key={key}>
                <span className="detail-key">{DETAIL_LABELS[key] || key}</span>
                <span className="detail-value">{formatDetailValue(rest[key])}</span>
              </div>
            ))}
            {extraKeys.length === 0 && <span className="muted small">没有额外字段</span>}
          </div>
          <div className="detail-full-time">完整时间：{fmtTime(time, true)}</div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [page, setPage] = useState('overview');
  const [settings, setSettings] = useState(null);
  const [draft, setDraft] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [events, setEvents] = useState([]);
  const [appInfo, setAppInfo] = useState(null);
  const [lists, setLists] = useState({
    highProcesses: '',
    agentProcesses: '',
    services: '',
    drivers: ''
  });
  const [endpointText, setEndpointText] = useState('');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState('');
  const [dirty, setDirty] = useState(false);
  const [readIds, setReadIds] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('agentwatch.readIds') || '[]');
      return new Set(Array.isArray(saved) ? saved : []);
    } catch {
      return new Set();
    }
  });
  const [unreadOnly, setUnreadOnly] = useState(false);

  const showFlash = (msg) => {
    setFlash(msg);
    window.clearTimeout(showFlash._t);
    showFlash._t = window.setTimeout(() => setFlash(''), 2600);
  };

  const persistRead = (set) => {
    try {
      localStorage.setItem('agentwatch.readIds', JSON.stringify([...set].slice(-2000)));
    } catch {}
  };

  const markRead = (id) => {
    if (!id) return;
    setReadIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      persistRead(next);
      return next;
    });
  };

  const markAllRead = () => {
    setReadIds((prev) => {
      const next = new Set(prev);
      events.forEach((ev) => next.add(ev.id));
      persistRead(next);
      return next;
    });
  };

  const applySettingsToForm = (s) => {
    if (!s) return;
    setDraft(s);
    setLists({
      highProcesses: (s.highProcesses || []).join('\n'),
      agentProcesses: (s.agentProcesses || []).join('\n'),
      services: (s.services || []).join('\n'),
      drivers: (s.drivers || []).join('\n')
    });
    setEndpointText((s.managementEndpoints || []).map((e) => `${e.address}:${e.port}`).join('\n'));
    setDirty(false);
  };

  useEffect(() => {
    let active = true;
    const api = window.agentwatch;
    const unsubs = [];

    Promise.resolve(api.getState()).then((data) => {
      if (!active || !data) return;
      setSettings(data.settings);
      applySettingsToForm(data.settings);
      setSnapshot(data.snapshot);
      setEvents((data.events || []).slice().reverse());
      setAppInfo(data.appInfo || null);
    });

    unsubs.push(
      api.onEvent((ev) => {
        setEvents((prev) => [ev, ...prev].slice(0, 800));
      })
    );
    unsubs.push(
      api.onState((s) => {
        setSnapshot(s);
      })
    );
    unsubs.push(
      api.onSettings((s) => {
        setSettings(s);
        applySettingsToForm(s);
      })
    );

    return () => {
      active = false;
      unsubs.forEach((fn) => typeof fn === 'function' && fn());
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = settings?.theme === 'light' ? 'light' : 'dark';
  }, [settings?.theme]);

  const paused = !!snapshot?.paused;
  const managementConnections = useMemo(
    () => (snapshot?.connections || []).filter((c) => c.management),
    [snapshot]
  );
  const activeConnections = snapshot?.connections || [];
  const highRunning = snapshot?.highProcessesRunning || [];
  const agentRunning = snapshot?.agentProcessesRunning || [];

  const stats = useMemo(() => {
    const out = { total: events.length, high: 0, medium: 0, info: 0, error: 0 };
    for (const ev of events) {
      if (ev.severity === 'high') out.high++;
      else if (ev.severity === 'medium') out.medium++;
      else if (ev.severity === 'error') out.error++;
      else out.info++;
    }
    return out;
  }, [events]);

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((ev) => {
      if (unreadOnly && readIds.has(ev.id)) return false;
      if (severityFilter !== 'all' && ev.severity !== severityFilter) return false;
      if (typeFilter !== 'all' && ev.type !== typeFilter) return false;
      if (q) {
        const hay = [
          ev.message,
          ev.process,
          ev.path,
          ev.remote,
          ev.port,
          ev.service,
          ev.driver,
          ev.old,
          ev.new
        ]
          .filter((x) => x !== undefined && x !== null)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [events, severityFilter, typeFilter, search, unreadOnly, readIds]);

  const unread = useMemo(() => {
    let high = 0;
    let total = 0;
    for (const ev of events) {
      if (readIds.has(ev.id)) continue;
      total++;
      if (ev.severity === 'high') high++;
    }
    return { high, total };
  }, [events, readIds]);
  const unreadHigh = unread.high;
  const unreadCount = unread.total;

  const tecConn = managementConnections.find((c) => c.remote === TEC_ADDRESS);
  const secConn = managementConnections.find((c) => c.remote === SEC_ADDRESS);

  const togglePause = async () => {
    if (!snapshot || busy) return;
    setBusy(true);
    try {
      const next = await window.agentwatch.setPaused(!snapshot.paused);
      if (next) setSnapshot(next);
    } finally {
      setBusy(false);
    }
  };

  const saveAll = async () => {
    if (!settings || !draft || busy) return;
    setBusy(true);
    try {
      const next = {
        ...draft,
        highProcesses: parseLines(lists.highProcesses),
        agentProcesses: parseLines(lists.agentProcesses),
        services: parseLines(lists.services),
        drivers: parseLines(lists.drivers),
        managementEndpoints: parseEndpoints(endpointText)
      };
      const saved = await window.agentwatch.saveSettings(next);
      setSettings(saved);
      applySettingsToForm(saved);
      showFlash('设置已保存并生效');
    } catch (e) {
      showFlash(`保存失败：${e.message || e}`);
    } finally {
      setBusy(false);
    }
  };

  const exportEvents = async (format) => {
    try {
      const res = await window.agentwatch.exportEvents(format);
      if (res && res.ok) showFlash(`已导出到 ${res.path}`);
      else showFlash('已取消导出');
    } catch (e) {
      showFlash(`导出失败：${e.message || e}`);
    }
  };

  const markDirty = () => setDirty(true);
  const updateList = (key, value) => {
    setLists((prev) => ({ ...prev, [key]: value }));
    markDirty();
  };
  const updateDraft = (patch) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    markDirty();
  };

  const pageMeta = {
    overview: { title: '概览', subtitle: '两套管控软件的当前状态与最近动态' },
    events: { title: '事件', subtitle: '按时间线查看进程、连接、服务与驱动变化' },
    rules: { title: '规则', subtitle: '自定义要盯住的进程、管理端点、服务与驱动' },
    settings: { title: '设置', subtitle: '通知、托盘、开机自启与外观' }
  }[page];

  const navItems = [
    { key: 'overview', label: '概览', icon: LayoutDashboard },
    { key: 'events', label: '事件', icon: List },
    { key: 'rules', label: '规则', icon: SlidersHorizontal },
    { key: 'settings', label: '设置', icon: SettingsIcon }
  ];

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <Shield size={22} />
          </div>
          <div>
            <div className="brand-name">AgentWatch</div>
            <div className="brand-sub">本地只读监控</div>
          </div>
        </div>

        <nav className="nav">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                className={`nav-item ${page === item.key ? 'active' : ''}`}
                onClick={() => setPage(item.key)}
              >
                <Icon size={18} />
                <span>{item.label}</span>
                {item.key === 'events' && unreadHigh > 0 && (
                  <span className="nav-badge">{unreadHigh}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className={`live-dot ${paused ? 'paused' : ''}`} />
          <div>
            <div className="sidebar-status">{paused ? '监控已暂停' : '监控运行中'}</div>
            <div className="sidebar-sub">心跳 {fmtTime(snapshot?.lastHeartbeat)}</div>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <h1>{pageMeta.title}</h1>
            <p className="subtitle">{pageMeta.subtitle}</p>
          </div>
          <div className="topbar-actions">
            <button className="btn ghost" onClick={() => window.agentwatch.openLogs()}>
              <FolderOpen size={16} />
              打开日志
            </button>
            <button
              className={`btn ${paused ? 'primary' : 'danger-soft'}`}
              onClick={togglePause}
              disabled={busy}
            >
              {paused ? <Play size={16} /> : <Pause size={16} />}
              {paused ? '恢复监控' : '暂停监控'}
            </button>
            {(page === 'rules' || page === 'settings') && (
              <button className="btn primary" onClick={saveAll} disabled={busy}>
                <Check size={16} />
                {busy ? '保存中…' : dirty ? '保存修改' : '保存设置'}
              </button>
            )}
          </div>
        </header>

        <div className="content">
          {page === 'overview' && snapshot && (
            <div className="page-stack">
              <section className="hero-card">
                <div className="hero-copy">
                  <div className="eyebrow">
                    <Activity size={14} />
                    LIVE MONITOR
                  </div>
                  <h2>{paused ? '监控已暂停' : '正在盯着 TEC / 360 的一举一动'}</h2>
                  <p className="hero-desc">
                    只读取进程、网络连接、服务与驱动状态。发现远程协助、截屏或新的管理连接时立刻通知你。
                  </p>
                  <div className="hero-meta">
                    <span><Clock size={14} /> 启动 {fmtTime(snapshot.startedAt)}</span>
                    <span><RefreshCw size={14} /> 进程数 {snapshot.processCount}</span>
                    <span><Gauge size={14} /> 轮询 {settings?.processIntervalMs || 1000} ms</span>
                  </div>
                </div>
                <div className="hero-stats">
                  <StatCard
                    icon={<Wifi size={18} />}
                    label="管理连接"
                    value={managementConnections.length}
                    sub={managementConnections.length ? '正在连接管理服务器' : '暂无活动连接'}
                    tone="cyan"
                  />
                  <StatCard
                    icon={<Shield size={18} />}
                    label="高风险进程"
                    value={highRunning.length}
                    sub={highRunning.length ? highRunning.join(' · ') : '当前没有'}
                    tone={highRunning.length ? 'red' : 'green'}
                  />
                  <StatCard
                    icon={<AlertTriangle size={18} />}
                    label="事件总数"
                    value={stats.total}
                    sub={`高风险 ${stats.high} · 提醒 ${stats.medium}`}
                    tone="violet"
                  />
                </div>
              </section>

              <div className="agent-grid">
                <AgentCard
                  name="TEC OCular Agent"
                  subtitle="文档透明加密 / 文件过滤 / 网络过滤"
                  server={TEC_SERVER}
                  connected={!!tecConn}
                  connection={tecConn}
                  accent="cyan"
                />
                <AgentCard
                  name="360 天擎 EDR"
                  subtitle="终端安全 / 进程与服务审计 / 远程协助"
                  server={SEC_SERVER}
                  connected={!!secConn}
                  connection={secConn}
                  accent="amber"
                />
              </div>

              <div className="grid-2">
                <section className="card">
                  <div className="card-head">
                    <h3>当前活跃连接</h3>
                    <span className="count-pill">{activeConnections.length}</span>
                  </div>
                  {activeConnections.length === 0 ? (
                    <div className="empty-state">
                      <Wifi size={22} />
                      <span>当前没有 TEC / 360 相关活动连接</span>
                    </div>
                  ) : (
                    <div className="table-wrap">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>进程</th>
                            <th>PID</th>
                            <th>方向</th>
                            <th>远端</th>
                            <th>端口</th>
                          </tr>
                        </thead>
                        <tbody>
                          {activeConnections.map((c) => (
                            <tr key={`${c.pid}-${c.remote}-${c.port}-${c.localPort || ''}-${c.inbound ? 'in' : 'out'}`}>
                              <td className="mono">{c.process}</td>
                              <td className="mono muted">{c.pid}</td>
                              <td>
                                <span className={`dir-pill ${c.inbound ? 'in' : 'out'}`}>
                                  {c.inbound ? '入站' : '出站'}
                                </span>
                              </td>
                              <td className="mono">{c.remote}</td>
                              <td className="mono">{c.port}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                <section className="card">
                  <div className="card-head">
                    <h3>最近事件</h3>
                    <button className="link-btn" onClick={() => setPage('events')}>
                      查看全部
                      <ChevronRight size={14} />
                    </button>
                  </div>
                  <div className="mini-events">
                    {events.slice(0, 6).map((ev) => (
                      <button
                        key={ev.id}
                        className="mini-event"
                        onClick={() => {
                          markRead(ev.id);
                          setExpandedId(ev.id);
                          setPage('events');
                        }}
                      >
                        <span className={`event-dot dot-${ev.severity}`} />
                        <span className="mini-event-main">
                          <span className="mini-event-msg">{ev.message}</span>
                          <span className="mini-event-meta">
                            {fmtTime(ev.time)} · {TYPE_LABELS[ev.type] || ev.type}
                          </span>
                        </span>
                        <SeverityBadge severity={ev.severity} />
                      </button>
                    ))}
                    {events.length === 0 && (
                      <div className="empty-state">
                        <Info size={22} />
                        <span>还没有事件</span>
                      </div>
                    )}
                  </div>
                </section>
              </div>

              <div className="grid-2">
                <StateCard title="服务状态" data={snapshot.services} emptyText="暂无服务状态" />
                <StateCard title="驱动状态" data={snapshot.drivers} emptyText="暂无驱动状态" />
              </div>

              <div className="muted-note">
                <Info size={14} />
                <span>
                  只读监控：不会修改、停止或绕过 TEC / 360。内核驱动内部的扫描、拦截和 TLS 内容不在可见范围内。
                </span>
              </div>
            </div>
          )}

          {page === 'events' && (
            <div className="page-stack">
              <section className="card events-card">
                <div className="filter-row">
                  <div className="chips">
                    {['all', ...SEVERITY_ORDER].map((sev) => (
                      <button
                        key={sev}
                        className={`chip ${severityFilter === sev ? 'active' : ''} chip-${sev}`}
                        onClick={() => setSeverityFilter(sev)}
                      >
                        {sev === 'all' ? '全部' : SEVERITY_LABELS[sev]}
                        <span className="chip-count">
                          {sev === 'all' ? events.length : stats[sev] || 0}
                        </span>
                      </button>
                    ))}
                    <button
                      className={`chip ${unreadOnly ? 'active' : ''}`}
                      onClick={() => setUnreadOnly((v) => !v)}
                    >
                      只看未读
                      <span className="chip-count">{unreadCount}</span>
                    </button>
                  </div>
                  <div className="filter-right">
                    <div className="search-box">
                      <Search size={15} />
                      <input
                        placeholder="搜索消息、进程、IP…"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                      />
                    </div>
                    <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                      <option value="all">全部类型</option>
                      {Object.entries(TYPE_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                    </select>
                    <button
                      className="btn ghost small"
                      onClick={markAllRead}
                      disabled={unreadCount === 0}
                    >
                      <Check size={14} /> 全部已读
                    </button>
                    <button className="btn ghost small" onClick={() => exportEvents('json')}>
                      <Download size={14} /> JSON
                    </button>
                    <button className="btn ghost small" onClick={() => exportEvents('csv')}>
                      <Download size={14} /> CSV
                    </button>
                  </div>
                </div>

                <div className="event-list">
                  {filteredEvents.map((ev) => (
                    <EventRow
                      key={ev.id}
                      ev={ev}
                      expanded={expandedId === ev.id}
                      read={readIds.has(ev.id)}
                      onToggle={() => {
                        markRead(ev.id);
                        setExpandedId(expandedId === ev.id ? null : ev.id);
                      }}
                    />
                  ))}
                  {filteredEvents.length === 0 && (
                    <div className="empty-state large">
                      <Search size={26} />
                      <span>{unreadOnly ? '没有未读事件' : '没有匹配的事件'}</span>
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}

          {page === 'rules' && draft && (
            <div className="page-stack">
              <section className="card">
                <div className="card-head">
                  <div>
                    <h3>监控进程</h3>
                    <p className="muted small">启动/退出时触发通知。高风险进程用红色提醒，核心 agent 用普通提醒。</p>
                  </div>
                </div>
                <div className="form-grid-2">
                  <label className="field">
                    <span className="field-label">高风险进程 <em>{parseLines(lists.highProcesses).length}</em></span>
                    <textarea
                      rows={8}
                      value={lists.highProcesses}
                      onChange={(e) => updateList('highProcesses', e.target.value)}
                      spellCheck={false}
                    />
                    <span className="field-hint">远程协助、截屏、桌面接收类工具，每行一个进程名（不含 .exe）。</span>
                  </label>
                  <label className="field">
                    <span className="field-label">核心 agent 进程 <em>{parseLines(lists.agentProcesses).length}</em></span>
                    <textarea
                      rows={8}
                      value={lists.agentProcesses}
                      onChange={(e) => updateList('agentProcesses', e.target.value)}
                      spellCheck={false}
                    />
                    <span className="field-hint">TEC / 360 的常驻进程，重启或新增实例时提醒。</span>
                  </label>
                </div>
              </section>

              <section className="card">
                <div className="card-head">
                  <div>
                    <h3>管理服务器端点</h3>
                    <p className="muted small">出现新的 Established 连接时提醒。每行一个 `IP:端口`。</p>
                  </div>
                </div>
                <label className="field">
                  <span className="field-label">端点列表 <em>{parseEndpoints(endpointText).length}</em></span>
                  <textarea
                    rows={4}
                    value={endpointText}
                    onChange={(e) => {
                      setEndpointText(e.target.value);
                      markDirty();
                    }}
                    spellCheck={false}
                    className="mono"
                  />
                  <span className="field-hint">当前：192.168.0.20:80（360）、192.168.0.20:8081（360 代理）、192.168.0.81:8237（TEC）。</span>
                </label>
              </section>

              <section className="card">
                <div className="card-head">
                  <div>
                    <h3>服务与驱动</h3>
                    <p className="muted small">状态或启动模式变化时提醒。每行一个服务名 / 驱动名。</p>
                  </div>
                </div>
                <div className="form-grid-2">
                  <label className="field">
                    <span className="field-label">服务 <em>{parseLines(lists.services).length}</em></span>
                    <textarea
                      rows={6}
                      value={lists.services}
                      onChange={(e) => updateList('services', e.target.value)}
                      spellCheck={false}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">驱动 <em>{parseLines(lists.drivers).length}</em></span>
                    <textarea
                      rows={6}
                      value={lists.drivers}
                      onChange={(e) => updateList('drivers', e.target.value)}
                      spellCheck={false}
                    />
                  </label>
                </div>
              </section>

              <section className="card">
                <div className="card-head">
                  <div>
                    <h3>轮询间隔</h3>
                    <p className="muted small">数值越小越灵敏，CPU 占用也会相应增加。</p>
                  </div>
                </div>
                <div className="form-grid-4">
                  {[
                    ['processIntervalMs', '进程 (ms)'],
                    ['networkIntervalMs', '网络 (ms)'],
                    ['serviceIntervalMs', '服务/驱动 (ms)'],
                    ['heartbeatIntervalMs', '心跳 (ms)']
                  ].map(([key, label]) => (
                    <label className="field" key={key}>
                      <span className="field-label">{label}</span>
                      <input
                        type="number"
                        min={500}
                        step={500}
                        value={draft[key]}
                        onChange={(e) => updateDraft({ [key]: e.target.value })}
                      />
                    </label>
                  ))}
                </div>
              </section>

              <div className="save-bar">
                <span className="muted small">
                  {dirty ? '有未保存的修改' : '规则与当前配置一致'}
                </span>
                <button className="btn primary" onClick={saveAll} disabled={busy}>
                  <Check size={16} /> 保存并应用
                </button>
              </div>
            </div>
          )}

          {page === 'settings' && draft && (
            <div className="page-stack">
              <section className="card">
                <div className="card-head">
                  <h3>通知与行为</h3>
                </div>
                <div className="toggle-list">
                  <Toggle
                    checked={!!draft.notify}
                    onChange={(v) => updateDraft({ notify: v })}
                    label="桌面提醒卡片"
                    description="发现高风险或提醒级事件时，在屏幕右下角弹出置顶提醒卡片"
                    icon={<Bell size={16} />}
                  />
                  <Toggle
                    checked={!!draft.sound}
                    onChange={(v) => updateDraft({ sound: v })}
                    label="提示音"
                    description="高风险或提醒事件弹出时播放提示音"
                    icon={draft.sound ? <Volume2 size={16} /> : <VolumeX size={16} />}
                  />
                  <Toggle
                    checked={!!draft.minimizeToTray}
                    onChange={(v) => updateDraft({ minimizeToTray: v })}
                    label="关闭窗口时最小化到托盘"
                    description="关闭主窗口后继续在后台监控，可从托盘重新打开"
                    icon={<Shield size={16} />}
                  />
                  <Toggle
                    checked={!!draft.autoStart}
                    onChange={(v) => updateDraft({ autoStart: v })}
                    label="开机自动启动"
                    description="登录 Windows 后自动启动并隐藏到托盘"
                    icon={<Power size={16} />}
                  />
                </div>
                <div className="test-alert-row">
                  <div className="toggle-copy">
                    <div className="toggle-label">
                      <Bell size={16} />
                      <span>测试提醒</span>
                    </div>
                    <div className="toggle-desc">立即弹出一条高风险提醒卡片并播放提示音，用来确认提醒链路正常</div>
                  </div>
                  <button
                    className="btn primary"
                    onClick={async () => {
                      await window.agentwatch.testAlert();
                      showFlash('已发送测试提醒');
                    }}
                  >
                    <Bell size={16} /> 发送测试提醒
                  </button>
                </div>
              </section>

              <section className="card">
                <div className="card-head">
                  <h3>外观</h3>
                </div>
                <div className="theme-picker">
                  <button
                    className={`theme-option ${draft.theme !== 'light' ? 'active' : ''}`}
                    onClick={() => updateDraft({ theme: 'dark' })}
                  >
                    <span className="theme-swatch dark" />
                    <span>深色</span>
                  </button>
                  <button
                    className={`theme-option ${draft.theme === 'light' ? 'active' : ''}`}
                    onClick={() => updateDraft({ theme: 'light' })}
                  >
                    <span className="theme-swatch light" />
                    <span>浅色</span>
                  </button>
                </div>
              </section>

              <section className="card">
                <div className="card-head">
                  <h3>关于</h3>
                </div>
                <div className="about-grid">
                  <div>
                    <span className="detail-key">版本</span>
                    <span className="mono">{appInfo?.version || '1.0.0'}</span>
                  </div>
                  <div>
                    <span className="detail-key">项目目录</span>
                    <span className="mono small break">{appInfo?.root || '—'}</span>
                  </div>
                  <div>
                    <span className="detail-key">日志文件</span>
                    <span className="mono small break">{appInfo?.logFile || '—'}</span>
                  </div>
                  <div>
                    <span className="detail-key">运行模式</span>
                    <span>{appInfo?.isPackaged ? '打包应用' : '开发运行'}</span>
                  </div>
                </div>
              </section>

              <div className="save-bar">
                <span className="muted small">{dirty ? '有未保存的修改' : '设置已同步'}</span>
                <button className="btn primary" onClick={saveAll} disabled={busy}>
                  <Check size={16} /> 保存设置
                </button>
              </div>
            </div>
          )}
        </div>

        {flash && (
          <div className="toast">
            <Check size={16} />
            <span>{flash}</span>
          </div>
        )}
      </main>
    </div>
  );
}
