import { useEffect, useState } from "react";
import type { PortalYears } from "@anagroci/contract/domain/portalYear";
import { api } from "../repository/api";

/** The years that are open. Null until read; the page works without the list, so a failed read shows nothing. */
export function usePortalYears(): PortalYears | null {
  const [years, setYears] = useState<PortalYears | null>(null);
  useEffect(() => {
    let live = true;
    api.years().then((y) => { if (live) setYears(y); }).catch(() => {});
    return () => { live = false; };
  }, []);
  return years;
}
