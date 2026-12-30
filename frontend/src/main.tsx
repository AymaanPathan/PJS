import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { FIRST_YEAR } from "@anagroci/contract/domain/portalYear";
import "./styles/global.css";
import App from "./App.tsx";
import { ServerUnreachable } from "./components/ServerUnreachable";
import { IS_DEMO, markDemoVisit, YEAR, yearUrl } from "./config/appMode";
import { api } from "./repository/api";

// Two tabs side by side, one real and one practice, or two years, must be told apart from the tab strip too.
if (IS_DEMO) {
  document.title = `DEMO · ${document.title}`;
  markDemoVisit();
} else if (YEAR !== null) {
  document.title = `${YEAR} · ${document.title}`;
}

const root = createRoot(document.getElementById("root")!);
const show = (page: ReactNode) => root.render(<StrictMode>{page}</StrictMode>);

/**
 * An address with no year is sent to one before the app starts, so what is on screen always says which year it is. The bare
 * site opens the current year; a link to a page was made before years existed, so it is the first year's.
 */
async function toAYear() {
  const { pathname, search, hash } = window.location;
  if (pathname !== "/") return window.location.replace(`/${FIRST_YEAR}${pathname}${search}${hash}`);
  try {
    window.location.replace(yearUrl((await api.years()).current));
  } catch {
    show(<ServerUnreachable onRetry={() => window.location.reload()} />);
  }
}

if (IS_DEMO || YEAR !== null) show(<App />);
else void toAYear();
