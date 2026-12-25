import { useEffect, useState } from "react";
import type { DemoPeople } from "@anagroci/contract/types/demo";
import { api } from "../repository/api";

/** The practice people of demo mode, and when its data was last loaded. Null until read, or when the demo server can't be reached. */
export function useDemoPeople(): DemoPeople | null {
  const [data, setData] = useState<DemoPeople | null>(null);
  useEffect(() => {
    let live = true;
    api.demoPeople().then((d) => { if (live) setData(d); }).catch(() => { /* the page works without the list */ });
    return () => { live = false; };
  }, []);
  return data;
}
