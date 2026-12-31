import type { Language } from "../i18n/provider";

const modes = {
  en: ["Desktop", "Mobile", "Social preview"],
  hi: ["डेस्कटॉप", "मोबाइल", "सोशल पूर्वावलोकन"],
  or: ["ଡେସ୍କଟପ୍", "ମୋବାଇଲ୍", "ସାମାଜିକ ପୂର୍ବାବଲୋକନ"]
};

export function PreviewModes({ language, view, select, title, description }: {
  language: Language; view: number; select: (index: number) => void; title: string; description: string;
}) {
  return <>
    <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
      {modes[language].map((label,index) => <button key={label} type="button"
        className={view === index ? "button primary" : "button secondary"}
        aria-pressed={view === index} onClick={() => select(index)}>{label}</button>)}
    </div>
    {view === 2 && <article style={{ maxWidth:420, overflowWrap:"anywhere" }}>
      <strong>{title}</strong><p>{description}</p>
    </article>}
  </>;
}
