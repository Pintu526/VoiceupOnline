import "./i18n/odiaDatesInstall";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { LanguageProvider, readyLanguage } from "./i18n";
import { initMonitoring } from "./monitoring";
import "./design/index.css";
import "./styles.css";
import "./pages/civic-ink.css";
import "./design/workspace.css";
import "./design/run.css";

initMonitoring();

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Root element not found");
}

void readyLanguage().then(() => createRoot(rootElement).render(
  <StrictMode>
    <ErrorBoundary>
      <LanguageProvider>
        <App />
      </LanguageProvider>
    </ErrorBoundary>
  </StrictMode>
));
