
import { useTranslation } from "../i18n/useTranslation";
import { formatGoalNumberWords } from "../utils/goalNumberWords";

export function GoalNumberWords({value}: {value: unknown}) {
  const { language } = useTranslation();
  const formatted = formatGoalNumberWords(value, language);

  if (formatted === null) return null;

  return (
    <small
      className="goal-number-words"
      lang={language}
      style={{
        display: "block",
        fontSize: ".8rem",
        fontWeight: 600,
        lineHeight: 1.45,
        color: "var(--text-soft, #475569)",
        overflowWrap: "anywhere",
        marginTop: ".15rem"
      }}
    >
      {formatted}
    </small>
  );
}
