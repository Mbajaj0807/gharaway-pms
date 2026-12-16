import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import LoginGate from "./pages/Login";
import { ToastProvider } from "./ui";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ToastProvider>
      <LoginGate>
        <App />
      </LoginGate>
    </ToastProvider>
  </StrictMode>,
);
