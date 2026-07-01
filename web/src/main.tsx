import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.tsx";
import VerifyPage from "./VerifyPage.tsx";
import CancelPage from "./CancelPage.tsx";

const path = window.location.pathname;
const Page = path === "/verify" ? VerifyPage : path === "/cancel" ? CancelPage : App;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Page />
  </StrictMode>
);
