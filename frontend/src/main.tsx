import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/global.css";
import App from "./App.tsx";
import { IS_DEMO, markDemoVisit } from "./config/appMode";

// Two tabs side by side, one real and one practice, must be told apart from the tab strip too.
if (IS_DEMO) {
  document.title = `DEMO · ${document.title}`;
  markDemoVisit();
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
