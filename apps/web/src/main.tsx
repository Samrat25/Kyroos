import "./polyfills";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { App } from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TooltipProvider delayDuration={150}>
      <App />
      <Toaster theme="dark" position="bottom-right" richColors closeButton />
    </TooltipProvider>
  </StrictMode>,
);
