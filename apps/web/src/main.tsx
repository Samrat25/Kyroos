import "./polyfills";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Router } from "./Router";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TooltipProvider delayDuration={150}>
      <Router />
      <Toaster theme="dark" position="bottom-right" richColors closeButton />
    </TooltipProvider>
  </StrictMode>,
);
