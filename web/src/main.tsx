import "@fontsource-variable/hanken-grotesk";
import "./style.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppProvider } from "./purse.tsx";
import { Shell } from "./shell.tsx";

createRoot(document.getElementById("root")!).render(<StrictMode><AppProvider><Shell /></AppProvider></StrictMode>);
