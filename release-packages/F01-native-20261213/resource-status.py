import ctypes, json
class MemoryStatus(ctypes.Structure):
    _fields_ = [('length', ctypes.c_ulong), ('load', ctypes.c_ulong), ('totalPhys', ctypes.c_ulonglong), ('availPhys', ctypes.c_ulonglong), ('totalPage', ctypes.c_ulonglong), ('availPage', ctypes.c_ulonglong), ('totalVirtual', ctypes.c_ulonglong), ('availVirtual', ctypes.c_ulonglong), ('extended', ctypes.c_ulonglong)]
m = MemoryStatus(); m.length = ctypes.sizeof(MemoryStatus)
if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m)):
    raise RuntimeError('Memory status unavailable')
print(json.dumps({'availablePhysicalMiB': m.availPhys // 1048576, 'availableCommitMiB': m.availPage // 1048576, 'totalCommitMiB': m.totalPage // 1048576, 'memoryLoadPercent': m.load}))
