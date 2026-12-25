import "../../i18n/odiaDatesInstall";
import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import OwnerApplication from "./OwnerApplication";
import { shellRoute } from "../runtime/route";

const root = document.getElementById("root");
if (!root) throw new Error("Engine root element not found");

const path = window.location.pathname.replace(/\/+$/, "");
const manufacturingKey = /^\/engine\/manufacture\/application\/([a-z0-9-]+)$/.exec(path)?.[1];
const ManufacturingPage = lazy(() => import("../ui/ManufacturingPage"));
const manufacturing = path === "/engine/manufacture" || manufacturingKey !== undefined;
// /engine/<slug>/... (or a verified application host) renders the installed application; everything else stays the owner console.
const shell = shellRoute(window.location);
const RuntimeApplication = lazy(() => import("../runtime/RuntimeApplication"));
const renderShell = () => createRoot(root).render(<StrictMode>{shell.kind === "runtime"
  ? <Suspense fallback={<p role="status">Loading…</p>}><RuntimeApplication route={shell} /></Suspense>
  : manufacturing
    ? <Suspense fallback={<p role="status">Loading configuration preview…</p>}><ManufacturingPage applicationKey={manufacturingKey} /></Suspense>
    : <OwnerApplication />}</StrictMode>);
// The home page is a page of its own; if it cannot be loaded, the shell's plain start page takes its place.
if (path === "/engine" && shell.kind === "owner") void import("../home/mount").then(({ mountEngineHome }) => mountEngineHome()).catch((error) => { console.error(error); document.body.replaceChildren(root); renderShell(); });
else renderShell();
