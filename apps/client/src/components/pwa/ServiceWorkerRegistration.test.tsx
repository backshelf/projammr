import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";

type ToastCall = [
  string,
  (
    | {
        id?: string;
        duration?: number;
        action?: { label: string; onClick: () => void };
      }
    | undefined
  ),
];

const toastMock = mock((...args: ToastCall) => {
  void args;
});
mock.module("sonner", () => ({ toast: toastMock }));

const { ServiceWorkerRegistration } =
  await import("./ServiceWorkerRegistration");

const origNodeEnv = process.env.NODE_ENV;

afterEach(() => {
  cleanup();
  toastMock.mockClear();
  (process.env as Record<string, string | undefined>).NODE_ENV = origNodeEnv;
  unstubAllGlobals();
});

describe("ServiceWorkerRegistration", () => {
  it("shows an update toast when a waiting worker is present and posts SKIP_WAITING on Reload", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";

    const postMessage = mock((...args: [unknown]) => {
      void args;
    });
    const update = mock(async () => {});
    const regListeners = new Map<string, Set<() => void>>();
    const swListeners = new Map<string, Set<() => void>>();

    const fakeRegistration = {
      waiting: { postMessage },
      installing: null,
      update,
      addEventListener: (type: string, cb: () => void) => {
        if (!regListeners.has(type)) regListeners.set(type, new Set());
        regListeners.get(type)!.add(cb);
      },
      removeEventListener: (type: string, cb: () => void) => {
        regListeners.get(type)?.delete(cb);
      },
    };

    const register = mock(async () => fakeRegistration);
    stubGlobal("navigator", {
      ...navigator,
      serviceWorker: {
        controller: {},
        register,
        addEventListener: (type: string, cb: () => void) => {
          if (!swListeners.has(type)) swListeners.set(type, new Set());
          swListeners.get(type)!.add(cb);
        },
        removeEventListener: (type: string, cb: () => void) => {
          swListeners.get(type)?.delete(cb);
        },
      },
    });

    render(<ServiceWorkerRegistration />);

    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    const [message, opts] = toastMock.mock.calls[0]!;
    expect(message).toBe("Update available");
    expect(opts?.action?.label).toBe("Reload");

    act(() => {
      opts?.action?.onClick();
    });
    expect(postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
  });
});
