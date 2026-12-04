import { Settings } from "@/core/service/Settings";
import { runThemeTransition } from "@/utils/themeTransition";
import { useRef } from "react";
import { flushSync } from "react-dom";
import { Moon, Sun } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "./ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export default function ThemeModeSwitch() {
  const { t } = useTranslation("settings");
  const [themeMode] = Settings.use("themeMode");
  const isDark = themeMode === "dark";
  const switchRef = useRef<HTMLButtonElement>(null);
  const handleToggle = () => {
    const rect = switchRef.current?.getBoundingClientRect();
    const origin = rect
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : { x: innerWidth / 2, y: 0 };
    void runThemeTransition(origin, () => {
      flushSync(() => {
        Settings.themeMode = Settings.themeMode === "dark" ? "light" : "dark";
      });
    });
  };

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          ref={switchRef}
          type="button"
          variant="ghost"
          size="icon"
          className="text-muted-foreground size-8"
          aria-label={t("themeMode.title")}
          role="switch"
          aria-checked={isDark}
          onClick={handleToggle}
        >
          {isDark ? <Moon /> : <Sun />}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="left">{isDark ? t("themeMode.options.dark") : t("themeMode.options.light")}</TooltipContent>
    </Tooltip>
  );
}
