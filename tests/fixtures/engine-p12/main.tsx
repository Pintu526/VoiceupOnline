import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "../../../src/businessOs/design/Primitives";
import { Studio } from "../../../src/engine/ui/Studio";

function BusyFixture() {
  const [busy, setBusy] = useState(false);
  const [activations, setActivations] = useState(0);
  return <main className="vu-design">
    <Button busy={busy} onClick={() => { setActivations((count) => count + 1); setBusy(true); }}>Save sample</Button>
    <Button onClick={() => setBusy(false)}>Finish sample save</Button>
    <output aria-label="Activations">{activations}</output>
  </main>;
}

const primitives = new URLSearchParams(location.search).has("primitives");
createRoot(document.getElementById("root")!).render(primitives ? <BusyFixture /> : <Studio />);
