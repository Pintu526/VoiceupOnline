import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import OwnerApplication from "./OwnerApplication";

const root = document.getElementById("root");
if (!root) throw new Error("Engine root element not found");

const path = window.location.pathname.replace(/\/+$/, "");
const manufacturingKey = /^\/engine\/manufacture\/application\/([a-z0-9-]+)$/.exec(path)?.[1];
const ManufacturingPage = lazy(() => import("../ui/ManufacturingPage"));
const manufacturing = path === "/engine/manufacture" || manufacturingKey !== undefined;
createRoot(root).render(<StrictMode>{manufacturing
  ? <Suspense fallback={<p role="status">Loading configuration preview…</p>}><ManufacturingPage applicationKey={manufacturingKey} /></Suspense>
  : <OwnerApplication />}</StrictMode>);
