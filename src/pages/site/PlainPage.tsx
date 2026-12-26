import type { ReactNode } from "react";
import { LanguageSwitcher } from "../../i18n";
import "./plain.css";

/** One look for the short pages that people reach through a link or a code: who is speaking, one matter, what to do next. */
export function PlainPage({ about, alert, children }: { about?: string; alert?: boolean; children: ReactNode }) {
  return <main className="v-plain">
    <header><a href="/"><strong>VoiceUp</strong>{about && <small>{about}</small>}</a><LanguageSwitcher /></header>
    <section role={alert ? "alert" : undefined}>{children}</section>
  </main>;
}
