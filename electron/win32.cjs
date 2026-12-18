const stripExe = (name) => String(name || '').replace(/\.exe$/i, '');
let api = null;

try {
  const koffi = require('koffi');
  const kernel32 = koffi.load('kernel32.dll');
  const iphlpapi = koffi.load('iphlpapi.dll');
  const user32 = koffi.load('user32.dll');

  const PROCESSENTRY32W = koffi.struct('PROCESSENTRY32W', {
    dwSize: 'uint32',
    cntUsage: 'uint32',
    th32ProcessID: 'uint32',
    th32DefaultHeapID: 'uintptr_t',
    th32ModuleID: 'uint32',
    cntThreads: 'uint32',
    th32ParentProcessID: 'uint32',
    pcPriClassBase: 'long',
    dwFlags: 'uint32',
    szExeFile: koffi.array('char16_t', 260, 'String')
  });
  const PE_SIZE = koffi.sizeof(PROCESSENTRY32W);
  const TCP_ROW_SIZE = 24;

  const CreateToolhelp32Snapshot = kernel32.func(
    'intptr_t __stdcall CreateToolhelp32Snapshot(uint32_t dwFlags, uint32_t th32ProcessID)'
  );
  const Process32FirstW = kernel32.func(
    'bool __stdcall Process32FirstW(intptr_t hSnapshot, _Inout_ PROCESSENTRY32W *lppe)'
  );
  const Process32NextW = kernel32.func(
    'bool __stdcall Process32NextW(intptr_t hSnapshot, _Inout_ PROCESSENTRY32W *lppe)'
  );
  const CloseHandle = kernel32.func('bool __stdcall CloseHandle(intptr_t hObject)');
  const GetExtendedTcpTable = iphlpapi.func(
    'uint32_t __stdcall GetExtendedTcpTable(void *pTcpTable, _Inout_ uint32_t *pdwSize, bool bOrder, uint32_t ulAf, int tableClass, uint32_t reserved)'
  );
  const MessageBeep = user32.func('bool __stdcall MessageBeep(uint32_t uType)');

  const ipv4 = (v) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >> 24) & 255].join('.');
  const portOf = (v) => ((v & 255) << 8) | ((v >> 8) & 255);

  api = {
    listProcesses() {
      const map = new Map();
      const snap = CreateToolhelp32Snapshot(2, 0);
      if (snap === -1 || snap === 0) return null;
      try {
        const pe = { dwSize: PE_SIZE };
        if (Process32FirstW(snap, pe)) {
          do {
            map.set(pe.th32ProcessID, stripExe(pe.szExeFile));
          } while (Process32NextW(snap, pe));
        }
      } finally {
        try { CloseHandle(snap); } catch {}
      }
      return map;
    },
    listTcp() {
      const sizes = [0];
      let ret = GetExtendedTcpTable(null, sizes, false, 2, 5, 0);
      if (ret !== 0 && ret !== 122) return null;
      const buf = Buffer.alloc(Math.max(4, sizes[0]));
      ret = GetExtendedTcpTable(buf, sizes, false, 2, 5, 0);
      if (ret !== 0) return null;
      const count = buf.readUInt32LE(0);
      const established = [];
      const listening = [];
      for (let i = 0; i < count; i++) {
        const off = 4 + i * TCP_ROW_SIZE;
        if (off + TCP_ROW_SIZE > buf.length) break;
        const state = buf.readUInt32LE(off);
        const pid = buf.readUInt32LE(off + 20);
        const localAddress = ipv4(buf.readUInt32LE(off + 4));
        const localPort = portOf(buf.readUInt32LE(off + 8));
        if (state === 5) {
          established.push({
            pid,
            localAddress,
            localPort,
            remoteAddress: ipv4(buf.readUInt32LE(off + 12)),
            remotePort: portOf(buf.readUInt32LE(off + 16))
          });
        } else if (state === 2) {
          listening.push({ pid, localAddress, localPort });
        }
      }
      return { established, listening };
    },
    beep(level) {
      try {
        return !!MessageBeep(level === 'high' ? 0x30 : 0x40);
      } catch {
        return false;
      }
    }
  };
} catch {
  api = null;
}

module.exports = {
  available: !!api,
  stripExe,
  beep: api ? api.beep : null,
  listProcesses: api ? api.listProcesses : null,
  listTcp: api ? api.listTcp : null
};
