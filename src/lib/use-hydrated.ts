import { useEffect } from "react";
import { DEVICE_LOG, syncDevice, useNightLog } from "@/lib/night-log";

export function useDeviceJournal() {
  const journal = useNightLog();
  useEffect(() => {
    syncDevice();
    function changed(event: StorageEvent) {
      if (event.key === DEVICE_LOG || !event.key) syncDevice();
    }
    window.addEventListener("storage", changed);
    window.addEventListener("pageshow", syncDevice);
    return () => {
      window.removeEventListener("storage", changed);
      window.removeEventListener("pageshow", syncDevice);
    };
  }, []);
  return journal;
}
