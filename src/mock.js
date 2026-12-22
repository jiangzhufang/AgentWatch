import DEFAULT_SETTINGS from '../shared/default-settings.json';

const now = Date.now();
const ago = (ms) => new Date(now - ms).toISOString();
export const MOCK_SETTINGS = DEFAULT_SETTINGS;

export function createMockData() {
  const events = [
    {
      id: 'mock-1',
      time: ago(12000),
      type: 'process_start',
      severity: 'high',
      message: '有动静：svctrl.exe（PID 21840）启动了，留意一下',
      process: 'svctrl',
      pid: 21840,
      path: 'C:\\Program Files (x86)\\360\\360Safe\\extbusiness\\remotecp\\svctrl.exe',
      highRisk: true
    },
    {
      id: 'mock-2',
      time: ago(45000),
      type: 'network_connect',
      severity: 'medium',
      message: '360qbus（4112）连上了 管理服务器 192.168.0.20:80',
      process: '360qbus',
      pid: 4112,
      remote: '192.168.0.20',
      port: 80,
      management: true
    },
    {
      id: 'mock-3',
      time: ago(90000),
      type: 'network_connect',
      severity: 'medium',
      message: 'wrdlv4（8416）连上了 管理服务器 192.168.0.81:8237',
      process: 'wrdlv4',
      pid: 8416,
      remote: '192.168.0.81',
      port: 8237,
      management: true
    },
    {
      id: 'mock-4',
      time: ago(180000),
      type: 'process_start',
      severity: 'medium',
      message: 'sdhelper2.exe（PID 3184）上线了',
      process: 'sdhelper2',
      pid: 3184,
      path: 'C:\\Windows\\SysWOW64\\sdhelper2.exe',
      highRisk: false
    },
    {
      id: 'mock-5',
      time: ago(300000),
      type: 'service_change',
      severity: 'medium',
      message: '服务 360EDRSensor 状态换了：Running|Auto → Stopped|Manual',
      service: '360EDRSensor',
      old: 'Running|Auto',
      new: 'Running|Auto'
    },
    {
      id: 'mock-6',
      time: ago(420000),
      type: 'baseline',
      severity: 'info',
      message: 'AgentWatch 上线，开始替你看家',
      processes: 361,
      relevantConnections: 3,
      managementConnections: [
        'wrdlv4(8416) -> 192.168.0.81:8237',
        '360qbus(4112) -> 192.168.0.20:80'
      ],
      highProcesses: [],
      services: 5,
      drivers: 14
    },
    {
      id: 'mock-7',
      time: ago(600000),
      type: 'heartbeat',
      severity: 'info',
      message: 'AgentWatch 还在值班，一切正常',
      processes: 362,
      relevantConnections: 3
    }
  ];

  const snapshot = {
    running: true,
    paused: false,
    startedAt: ago(600000),
    lastHeartbeat: ago(5000),
    processCount: 362,
    connections: [
      { pid: 8416, process: 'wrdlv4', remote: '192.168.0.81', port: 8237, localPort: 55912, management: true, inbound: false },
      { pid: 4112, process: '360qbus', remote: '192.168.0.20', port: 80, localPort: 55808, management: true, inbound: false }
    ],
    services: {
      '360EDRSensor': 'Running · Auto',
      '360qbus': 'Running · Auto',
      'eppservice': 'Running · Auto',
      'ZhuDongFangYu': 'Running · Auto',
      'dsmainsrv': 'Stopped · Manual'
    },
    drivers: {
      TsdEncrypt: 'Running · Boot',
      TsdEncryptMF: 'Running · System',
      TWfpFrame: 'Running · System',
      TSecBxFlt: 'Running · Manual',
      '360AvFlt': 'Running · Manual',
      '360FsFlt': 'Running · System',
      '360netmon': 'Running · System'
    },
    highProcessesRunning: [],
    agentProcessesRunning: ['360Tray', '360epp', '360qbus', 'ZhuDongFangYu', 'sdhelper2', 'wrdlv4'],
    lastError: null
  };

  return {
    settings: JSON.parse(JSON.stringify(MOCK_SETTINGS)),
    snapshot,
    events,
    appInfo: {
      version: '1.0.2',
      root: 'C:\\Users\\JZF\\AgentWatch',
      logFile: 'C:\\Users\\JZF\\AgentWatch\\logs\\events.jsonl',
      isPackaged: false
    }
  };
}

export function attachMockApi() {
  const data = createMockData();
  window.agentwatch = {
    getState: async () => data,
    setPaused: async (paused) => {
      data.snapshot.paused = paused;
      return data.snapshot;
    },
    saveSettings: async (settings) => {
      data.settings = settings;
      return settings;
    },
    exportEvents: async () => ({ ok: false }),
    openLogs: async () => {},
    testAlert: async () => true,
    onEvent: () => () => {},
    onState: () => () => {},
    onSettings: () => () => {}
  };
  return data;
}
