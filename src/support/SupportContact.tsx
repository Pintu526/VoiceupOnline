import { useTranslation } from "../i18n/useTranslation";
import { SupportView, supportContact } from "./SupportView";

export { supportContact };
export function SupportContactLine(props: { topic?: string; contact?: typeof supportContact }) {
  const { language } = useTranslation();
  return <SupportView language={language} {...props} />;
}
