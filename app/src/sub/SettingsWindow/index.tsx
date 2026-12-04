import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { store } from "@/state";
import { atom, useAtom } from "jotai";
import { Blocks, Brush, Command, HandHeart, Info, Keyboard, Settings, User } from "lucide-react";
import { useTranslation } from "react-i18next";
import AboutTab from "./about";
import AccountTab from "./account";
import CreditsTab from "./credits";
import CustomizationTab from "./customization";
import ExtensionsTab from "./extensions";
import KeyBindsPage from "./keybinds";
import KeyBindsGlobalPage from "./keybindsGlobal";
import SettingsTab from "./settings";

const sections = [
  { id: "settings", label: "通用", icon: Settings, Page: SettingsTab },
  { id: "keybinds", label: "快捷键", icon: Keyboard, Page: KeyBindsPage },
  { id: "keybindsGlobal", label: "全局快捷键", icon: Command, Page: KeyBindsGlobalPage },
  { id: "customization", label: "个性化", icon: Brush, Page: CustomizationTab },
  { id: "account", label: "账户", icon: User, Page: AccountTab },
  { id: "extensions", label: "扩展", icon: Blocks, Page: ExtensionsTab },
  { id: "about", label: "关于", icon: Info, Page: AboutTab },
  { id: "credits", label: "鸣谢", icon: HandHeart, Page: CreditsTab },
] as const;

type TabName = (typeof sections)[number]["id"];
const settingsDialogAtom = atom<{ open: boolean; tab: TabName; returnFocus: HTMLElement | null }>({
  open: false,
  tab: "settings",
  returnFocus: null,
});

export default function SettingsWindow() {
  const [dialog, setDialog] = useAtom(settingsDialogAtom);
  const { t } = useTranslation("canvasTabs");
  return (
    <Dialog open={dialog.open} onOpenChange={(open) => setDialog((current) => ({ ...current, open }))}>
      <DialogContent
        data-pg-settings-dialog
        aria-describedby={undefined}
        className="flex h-[min(52rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(70rem,calc(100vw-2rem))]"
        onEscapeKeyDown={(event) => {
          if (document.querySelector("[data-pg-settings-dialog] [data-pg-recording-shortcut]")) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          if (dialog.returnFocus?.isConnected) {
            event.preventDefault();
            dialog.returnFocus.focus();
          }
        }}
      >
        <DialogHeader className="shrink-0 px-4 py-4 pr-12 text-left sm:px-6">
          <DialogTitle>{t("settings")}</DialogTitle>
        </DialogHeader>
        <Tabs
          value={dialog.tab}
          onValueChange={(tab) => setDialog((current) => ({ ...current, tab: tab as TabName }))}
          className="min-h-0 flex-1 gap-0"
        >
          <div className="border-border/70 shrink-0 overflow-x-auto border-b px-2 sm:px-4">
            <TabsList variant="line" aria-label={t("settings")} className="h-10 min-w-max">
              {sections.map(({ id, label, icon: Icon }) => (
                <TabsTrigger key={id} value={id} className="px-2 sm:px-3">
                  <Icon />
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          {sections.map(({ id, Page }) => (
            <TabsContent
              key={id}
              value={id}
              className="min-h-0 min-w-0 overflow-auto [--settings-sidebar-width:clamp(8rem,24vw,13rem)] [&_[data-slot=sidebar-container]]:flex [&_[data-slot=sidebar-container]]:w-(--settings-sidebar-width) [&_[data-slot=sidebar-gap]]:w-(--settings-sidebar-width) [&_[data-slot=sidebar]]:block"
            >
              <Page />
            </TabsContent>
          ))}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

SettingsWindow.open = (tab: TabName = "settings") => {
  store.set(settingsDialogAtom, (current) => ({
    open: true,
    tab,
    returnFocus: current.open
      ? current.returnFocus
      : document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null,
  }));
};
