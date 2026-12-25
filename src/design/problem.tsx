import type { ReactNode } from "react";
import { useTranslation } from "../i18n";
import { helps, why, type ProblemKind, type Words } from "./problemKind.ts";
export { problemOf, problemSentence, type ProblemKind } from "./problemKind.ts";

const again: Words = ["Try again", "फिर कोशिश करें", "ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ"], signIn: Words = ["Sign in", "साइन इन करें", "ସାଇନ୍ ଇନ୍ କରନ୍ତୁ"];
/** The page section shown in place of records that could not be opened. */
export function Problem({ kind, title, onRetry, children }: { kind: ProblemKind; title: string; onRetry?: () => unknown; children?: ReactNode }) {
  const { language } = useTranslation(), at = language === "hi" ? 1 : language === "or" ? 2 : 0;
  return <section className="v-problem" role="alert" data-kind={kind}>
    <h2>{title}</h2><p>{why[kind][at]}</p>
    <div className="v-problem-ways">
      {onRetry && helps.includes(kind) && <button type="button" className="primary-button" onClick={() => void onRetry()}>{again[at]}</button>}
      {(kind === "signed_out" || kind === "no_server") && <a className="primary-button" href="/login">{signIn[at]}</a>}
      {children}
    </div>
  </section>;
}
/** An empty place that says what goes here and how to begin. */
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="v-empty"><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>;
}
