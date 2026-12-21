export interface WindowsForegroundApi {
  readonly getCurrentThreadId: () => number;
  readonly getForegroundWindow: () => bigint;
  readonly getWindowClassName: (windowHandle: bigint) => string;
  readonly getWindowThreadId: (windowHandle: bigint) => number;
  readonly getWindowThreadAndProcessId: (windowHandle: bigint) => {
    readonly threadId: number;
    readonly processId: number;
  };
  readonly getWindowText: (windowHandle: bigint) => string;
  readonly getWindowRect: (
    windowHandle: bigint,
  ) =>
    | { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
    | undefined;
  readonly isWindow: (windowHandle: bigint) => boolean;
  readonly isWindowVisible: (windowHandle: bigint) => boolean;
  readonly isWindowMinimized: (windowHandle: bigint) => boolean;
  readonly getWindowPlacement: (handle: bigint) => Buffer | undefined;
  readonly restorePlacement: (
    handle: bigint,
    placement: Buffer,
    mode: "normal" | "minimized" | "hidden",
  ) => boolean;
  readonly moveOffscreen: (handle: bigint) => number | undefined;
  readonly isWindowCloaked: (windowHandle: bigint) => boolean;
  readonly getTopWindow: (windowHandle: bigint) => bigint;
  readonly getNextWindow: (windowHandle: bigint) => bigint;
  readonly findTopLevelWindow: (after: bigint, className: string) => bigint;
  readonly firstChildWindow: (parentHandle: bigint, afterHandle: bigint) => bigint;
  readonly getClientSize: (
    windowHandle: bigint,
  ) => { readonly width: number; readonly height: number } | undefined;
  readonly clientToScreen: (
    windowHandle: bigint,
    x: number,
    y: number,
  ) => { readonly x: number; readonly y: number } | undefined;
  readonly postMessage: (
    windowHandle: bigint,
    message: number,
    wParam: bigint,
    lParam: bigint,
  ) => boolean;
  readonly getProcessImagePath: (processId: number) => string;
  readonly getProcessCreationTimeMs: (processId: number) => number | undefined;
  readonly isKeyDown: (virtualKey: number) => boolean;
  readonly attachThreadInput: (
    sourceThreadId: number,
    targetThreadId: number,
    attach: boolean,
  ) => boolean;
  readonly setForegroundWindow: (windowHandle: bigint) => boolean;
}

const WINDOWS_SHELL_HOSTED_WINDOW_CLASSES = new Set(["ApplicationFrameWindow"]);

function nativeWindowHandle(buffer: Buffer): bigint {
  if (buffer.length === 8) return buffer.readBigUInt64LE();
  if (buffer.length === 4) return BigInt(buffer.readUInt32LE());
  throw new Error(`Unsupported Windows window handle size: ${String(buffer.length)} bytes.`);
}

export function activateWindowsForegroundWithApi(
  handleBuffer: Buffer,
  api: WindowsForegroundApi,
): boolean {
  const targetWindow = nativeWindowHandle(handleBuffer);
  const foregroundWindow = api.getForegroundWindow();
  if (targetWindow === foregroundWindow) return true;

  const currentThreadId = api.getCurrentThreadId();
  const foregroundThreadId = foregroundWindow === 0n ? 0 : api.getWindowThreadId(foregroundWindow);
  const shouldAttach =
    currentThreadId !== 0 && foregroundThreadId !== 0 && currentThreadId !== foregroundThreadId;
  const attached = shouldAttach && api.attachThreadInput(currentThreadId, foregroundThreadId, true);

  try {
    return api.setForegroundWindow(targetWindow);
  } finally {
    if (attached) {
      api.attachThreadInput(currentThreadId, foregroundThreadId, false);
    }
  }
}

function isWindowsShellHostedForegroundWithApi(api: WindowsForegroundApi): boolean {
  const foregroundWindow = api.getForegroundWindow();
  return (
    foregroundWindow !== 0n &&
    WINDOWS_SHELL_HOSTED_WINDOW_CLASSES.has(api.getWindowClassName(foregroundWindow))
  );
}

let windowsForegroundApiPromise: Promise<WindowsForegroundApi> | undefined;

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

export function loadWindowsForegroundApi(): Promise<WindowsForegroundApi> {
  windowsForegroundApiPromise ??= import("ffi-rs").then((ffi) => {
    const { DataType, arrayConstructor, createPointer, load, open, restorePointer, unwrapPointer } =
      ffi;
    const kernel32 = "aicodev-kernel32";
    const user32 = "aicodev-user32";
    const dwmapi = "aicodev-dwmapi";
    open({ library: kernel32, path: "kernel32.dll" });
    open({ library: user32, path: "user32.dll" });
    open({ library: dwmapi, path: "dwmapi.dll" });

    return {
      getCurrentThreadId: () =>
        load({
          library: kernel32,
          funcName: "GetCurrentThreadId",
          retType: DataType.U32,
          paramsType: [],
          paramsValue: [],
        }),
      getForegroundWindow: () =>
        load({
          library: user32,
          funcName: "GetForegroundWindow",
          retType: DataType.BigInt,
          paramsType: [],
          paramsValue: [],
        }) as bigint,
      getWindowClassName: (windowHandle) => {
        const buffer = Buffer.alloc(512);
        const length = load({
          library: user32,
          funcName: "GetClassNameW",
          retType: DataType.I32,
          paramsType: [DataType.BigInt, DataType.U8Array, DataType.I32],
          paramsValue: [windowHandle, buffer, buffer.byteLength / 2],
        });
        return length > 0 ? buffer.subarray(0, length * 2).toString("utf16le") : "";
      },
      getWindowThreadId: (windowHandle) =>
        load({
          library: user32,
          funcName: "GetWindowThreadProcessId",
          retType: DataType.U32,
          paramsType: [DataType.BigInt, DataType.BigInt],
          paramsValue: [windowHandle, 0n],
        }),
      getWindowThreadAndProcessId: (windowHandle) => {
        const out = Buffer.alloc(4);
        const threadId = load({
          library: user32,
          funcName: "GetWindowThreadProcessId",
          retType: DataType.U32,
          paramsType: [DataType.BigInt, DataType.U8Array],
          paramsValue: [windowHandle, out],
        });
        return { threadId, processId: out.readUInt32LE(0) };
      },
      getWindowText: (windowHandle) => {
        const buffer = Buffer.alloc(2 * 1024);
        const length = load({
          library: user32,
          funcName: "GetWindowTextW",
          retType: DataType.I32,
          paramsType: [DataType.BigInt, DataType.U8Array, DataType.I32],
          paramsValue: [windowHandle, buffer, buffer.byteLength / 2],
        });
        return length > 0 ? buffer.subarray(0, length * 2).toString("utf16le") : "";
      },
      getWindowRect: (windowHandle) => {
        const rect = Buffer.alloc(16);
        const ok = load({
          library: user32,
          funcName: "GetWindowRect",
          retType: DataType.Boolean,
          paramsType: [DataType.BigInt, DataType.U8Array],
          paramsValue: [windowHandle, rect],
        });
        if (!ok) return undefined;
        const left = rect.readInt32LE(0);
        const top = rect.readInt32LE(4);
        return {
          x: left,
          y: top,
          width: Math.max(0, rect.readInt32LE(8) - left),
          height: Math.max(0, rect.readInt32LE(12) - top),
        };
      },
      isWindow: (windowHandle) =>
        load({
          library: user32,
          funcName: "IsWindow",
          retType: DataType.Boolean,
          paramsType: [DataType.BigInt],
          paramsValue: [windowHandle],
        }),
      isWindowVisible: (windowHandle) =>
        load({
          library: user32,
          funcName: "IsWindowVisible",
          retType: DataType.Boolean,
          paramsType: [DataType.BigInt],
          paramsValue: [windowHandle],
        }),
      isWindowMinimized: (windowHandle) =>
        load({
          library: user32,
          funcName: "IsIconic",
          retType: DataType.Boolean,
          paramsType: [DataType.BigInt],
          paramsValue: [windowHandle],
        }),
      getWindowPlacement: (handle) => {
        // WINDOWPLACEMENT contains only 32-bit fields, including on Win64.
        const placement = Buffer.alloc(44);
        placement.writeUInt32LE(placement.length);
        return load({
          library: user32,
          funcName: "GetWindowPlacement",
          retType: DataType.Boolean,
          paramsType: [DataType.BigInt, DataType.U8Array],
          paramsValue: [handle, placement],
        })
          ? placement
          : undefined;
      },
      restorePlacement: (handle, placement, mode) => {
        const next = Buffer.from(placement);
        next.writeUInt32LE(mode === "minimized" ? 7 : mode === "hidden" ? 0 : 4, 8); // SW_SHOWMINNOACTIVE / SW_SHOWNOACTIVATE
        return load({
          library: user32,
          funcName: "SetWindowPlacement",
          retType: DataType.Boolean,
          paramsType: [DataType.BigInt, DataType.U8Array],
          paramsValue: [handle, next],
        });
      },
      moveOffscreen: (handle) => {
        const metric = (index: number) =>
          load({
            library: user32,
            funcName: "GetSystemMetrics",
            retType: DataType.I32,
            paramsType: [DataType.I32],
            paramsValue: [index],
          });
        const x = metric(76) + metric(78) + 32; // SM_XVIRTUALSCREEN + SM_CXVIRTUALSCREEN
        return load({
          library: user32,
          funcName: "SetWindowPos",
          retType: DataType.Boolean,
          paramsType: [
            DataType.BigInt,
            DataType.BigInt,
            DataType.I32,
            DataType.I32,
            DataType.I32,
            DataType.I32,
            DataType.U32,
          ],
          paramsValue: [handle, 1n, x, 0, 0, 0, 0x211], // HWND_BOTTOM, NOSIZE | NOACTIVATE | NOOWNERZORDER
        })
          ? x
          : undefined;
      },
      isWindowCloaked: (windowHandle) => {
        const value = Buffer.alloc(4);
        const hresult = load({
          library: dwmapi,
          funcName: "DwmGetWindowAttribute",
          retType: DataType.I32,
          paramsType: [DataType.BigInt, DataType.U32, DataType.U8Array, DataType.U32],
          paramsValue: [windowHandle, 14, value, value.byteLength],
        });
        return hresult === 0 && value.readUInt32LE(0) !== 0;
      },
      getTopWindow: (windowHandle) =>
        load({
          library: user32,
          funcName: "GetTopWindow",
          retType: DataType.BigInt,
          paramsType: [DataType.BigInt],
          paramsValue: [windowHandle],
        }) as bigint,
      getNextWindow: (windowHandle) =>
        load({
          library: user32,
          funcName: "GetWindow",
          retType: DataType.BigInt,
          paramsType: [DataType.BigInt, DataType.U32],
          paramsValue: [windowHandle, 2],
        }) as bigint,
      findTopLevelWindow: (after, className) =>
        load({
          library: user32,
          funcName: "FindWindowExW",
          retType: DataType.BigInt,
          paramsType: [DataType.BigInt, DataType.BigInt, DataType.U8Array, DataType.BigInt],
          paramsValue: [0n, after, Buffer.from(className + "\0", "utf16le"), 0n],
        }) as bigint,
      firstChildWindow: (parentHandle, afterHandle) =>
        load({
          library: user32,
          funcName: "FindWindowExW",
          retType: DataType.BigInt,
          paramsType: [DataType.BigInt, DataType.BigInt, DataType.BigInt, DataType.BigInt],
          paramsValue: [parentHandle, afterHandle, 0n, 0n],
        }) as bigint,
      getClientSize: (windowHandle) => {
        const rect = Buffer.alloc(16);
        const ok = load({
          library: user32,
          funcName: "GetClientRect",
          retType: DataType.Boolean,
          paramsType: [DataType.BigInt, DataType.U8Array],
          paramsValue: [windowHandle, rect],
        });
        if (!ok) return undefined;
        return {
          width: Math.max(0, rect.readInt32LE(8) - rect.readInt32LE(0)),
          height: Math.max(0, rect.readInt32LE(12) - rect.readInt32LE(4)),
        };
      },
      clientToScreen: (windowHandle, x, y) => {
        const point = Buffer.alloc(8);
        point.writeInt32LE(x, 0);
        point.writeInt32LE(y, 4);
        const ok = load({
          library: user32,
          funcName: "ClientToScreen",
          retType: DataType.Boolean,
          paramsType: [DataType.BigInt, DataType.U8Array],
          paramsValue: [windowHandle, point],
        });
        if (!ok) return undefined;
        return { x: point.readInt32LE(0), y: point.readInt32LE(4) };
      },
      postMessage: (windowHandle, message, wParam, lParam) =>
        load({
          library: user32,
          funcName: "PostMessageW",
          retType: DataType.Boolean,
          paramsType: [DataType.BigInt, DataType.U32, DataType.BigInt, DataType.BigInt],
          paramsValue: [windowHandle, message, wParam, lParam],
        }),
      getProcessImagePath: (processId) => {
        const handle = load({
          library: kernel32,
          funcName: "OpenProcess",
          retType: DataType.BigInt,
          paramsType: [DataType.U32, DataType.Boolean, DataType.U32],
          paramsValue: [PROCESS_QUERY_LIMITED_INFORMATION, false, processId],
        }) as bigint;
        if (handle === 0n) return "";
        try {
          const buffer = Buffer.alloc(2 * 32_768);
          const size = Buffer.alloc(4);
          size.writeUInt32LE(buffer.byteLength / 2, 0);
          const ok = load({
            library: kernel32,
            funcName: "QueryFullProcessImageNameW",
            retType: DataType.Boolean,
            paramsType: [DataType.BigInt, DataType.U32, DataType.U8Array, DataType.U8Array],
            paramsValue: [handle, 0, buffer, size],
          });
          return ok ? buffer.subarray(0, size.readUInt32LE(0) * 2).toString("utf16le") : "";
        } finally {
          load({
            library: kernel32,
            funcName: "CloseHandle",
            retType: DataType.Boolean,
            paramsType: [DataType.BigInt],
            paramsValue: [handle],
          });
        }
      },
      getProcessCreationTimeMs: (processId) => {
        const handle = load({
          library: kernel32,
          funcName: "OpenProcess",
          retType: DataType.BigInt,
          paramsType: [DataType.U32, DataType.Boolean, DataType.U32],
          paramsValue: [PROCESS_QUERY_LIMITED_INFORMATION, false, processId],
        }) as bigint;
        if (handle === 0n) return undefined;
        try {
          const buffers = [0, 1, 2, 3].map(() => Buffer.alloc(8));
          const types = buffers.map((buffer) =>
            arrayConstructor({ type: DataType.U8Array, length: buffer.length }),
          );
          const pointers = createPointer({ paramsType: types, paramsValue: [...buffers] });
          const ok = load({
            library: kernel32,
            funcName: "GetProcessTimes",
            retType: DataType.Boolean,
            paramsType: [DataType.BigInt, ...types.map(() => DataType.External)],
            paramsValue: [handle, ...unwrapPointer(pointers)],
          });
          if (!ok) return undefined;
          const written = restorePointer({ retType: types, paramsValue: pointers }) as unknown as
            | Array<Array<number>>
            | undefined;
          const creation = Buffer.from(written?.[0] ?? []);
          if (creation.length < 8) return undefined;
          const fileTime =
            (BigInt(creation.readUInt32LE(4)) << 32n) + BigInt(creation.readUInt32LE(0));
          const epochMs = Number((fileTime - 116444736000000000n) / 10000n);
          return Number.isSafeInteger(epochMs) && epochMs > 0 ? epochMs : undefined;
        } catch {
          return undefined;
        } finally {
          load({
            library: kernel32,
            funcName: "CloseHandle",
            retType: DataType.Boolean,
            paramsType: [DataType.BigInt],
            paramsValue: [handle],
          });
        }
      },
      isKeyDown: (virtualKey) =>
        (load({
          library: user32,
          funcName: "GetAsyncKeyState",
          retType: DataType.I16,
          paramsType: [DataType.I32],
          paramsValue: [virtualKey],
        }) &
          0x8000) !==
        0,
      attachThreadInput: (sourceThreadId, targetThreadId, attach) =>
        load({
          library: user32,
          funcName: "AttachThreadInput",
          retType: DataType.Boolean,
          paramsType: [DataType.U32, DataType.U32, DataType.Boolean],
          paramsValue: [sourceThreadId, targetThreadId, attach],
        }),
      setForegroundWindow: (windowHandle) =>
        load({
          library: user32,
          funcName: "SetForegroundWindow",
          retType: DataType.Boolean,
          paramsType: [DataType.BigInt],
          paramsValue: [windowHandle],
        }),
    } satisfies WindowsForegroundApi;
  });
  return windowsForegroundApiPromise;
}

export async function activateWindowsForeground(handleBuffer: Buffer): Promise<void> {
  const api = await loadWindowsForegroundApi();
  if (activateWindowsForegroundWithApi(handleBuffer, api)) return;
  throw new Error("Windows refused to activate the aicodev window.");
}

export async function isWindowsShellHostedForeground(): Promise<boolean> {
  return isWindowsShellHostedForegroundWithApi(await loadWindowsForegroundApi());
}
