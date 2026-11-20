import { useEffect, useState } from "react";

import { getAppInfo, type AppInfo } from "@/lib/ipc/commands";

export type IpcStatus = "loading" | "ok" | "unavailable";

export type AppInfoState = {
  info: AppInfo | null;
  status: IpcStatus;
};

/** Load app metadata over typed IPC; degrades gracefully in a plain browser. */
export function useAppInfo(): AppInfoState {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [status, setStatus] = useState<IpcStatus>("loading");

  useEffect(() => {
    let active = true;

    getAppInfo()
      .then((value) => {
        if (active) {
          setInfo(value);
          setStatus("ok");
        }
      })
      .catch(() => {
        if (active) {
          setInfo(null);
          setStatus("unavailable");
        }
      });

    return () => {
      active = false;
    };
  }, []);

  return { info, status };
}
