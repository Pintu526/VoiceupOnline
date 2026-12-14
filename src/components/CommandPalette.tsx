import * as Dialog from "@radix-ui/react-dialog";
import { Search } from "lucide-react";
import { useTranslation } from "../i18n";

interface CommandItem {
  label: string;
  detail: string;
  action: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  query: string;
  setQuery: (query: string) => void;
  items: CommandItem[];
}

export function CommandPalette({
  open,
  onOpenChange,
  query,
  setQuery,
  items
}: CommandPaletteProps) {
  const { t, language } = useTranslation();
  const search = language === "hi" ? "कार्यक्षेत्र खोजें" : language === "or" ? "କାର୍ଯ୍ୟକ୍ଷେତ୍ର ଖୋଜନ୍ତୁ" : "Search workspace";
  const empty = language === "hi" ? "कोई परिणाम नहीं मिला।" : language === "or" ? "କୌଣସି ଫଳାଫଳ ମିଳିଲା ନାହିଁ।" : "No results found.";
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="command-overlay" />
        <Dialog.Content className="command-dialog" aria-describedby={undefined}>
          <Dialog.Title className="civic-sr-only">{t("settings.shell.commandPalette")}</Dialog.Title>
          <div className="command-search">
            <Search size={18} aria-hidden="true" />
            <input
              autoFocus
              aria-label={search}
              placeholder={search}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <kbd>Esc</kbd>
          </div>
          <div className="command-list">
            {items.length === 0 ? (
              <div className="command-empty" role="status">{empty}</div>
            ) : (
              items.slice(0, 9).map((item) => (
                <button
                  key={`${item.label}-${item.detail}`}
                  type="button"
                  onClick={() => {
                    item.action();
                    setQuery("");
                    onOpenChange(false);
                  }}
                >
                  <span>{item.label}</span>
                  {item.detail && <small>{item.detail}</small>}
                </button>
              ))
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
