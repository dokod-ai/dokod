import { type ComponentType, useEffect, useMemo } from "react";
import {
  ArrowRightIcon,
  FileCodeIcon,
  HealthIcon,
  ProductDocIcon,
  WebIcon,
} from "@dokod/ui-system/icons";
import {
  CalendarLinedIcon,
  SparklesLinedIcon,
} from "@dokod/ui-system/icons/linear-icons";
import {
  GitPullRequestIcon,
  SpreadsheetFileIcon,
  TaskIcon,
  TerminalLinedIcon,
  WarningLinedIcon,
  WorktreeLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import type { IconProps } from "@dokod/ui-system/icons/types";
import {
  ensureI18nNamespaces,
  isI18nNamespaceLoaded,
  useDokodI18n,
  type DokodTranslateFn,
} from "../../../i18n";
import type { AutomationFrequency } from "../domain/schedule";
import {
  getAutomationExamples,
  getAutomationExampleSceneLabel,
  type AutomationExampleSceneId,
} from "../domain/templates";
import { useAutomations } from "./shared";
import { useSlidingIndicator } from "../../../shared/useSlidingIndicator";

type TemplateVisual = {
  icon: ComponentType<IconProps>;
  accent: string;
};

const templateVisuals: Record<string, TemplateVisual> = {
  "github-pr-ready-review": {
    icon: GitPullRequestIcon,
    accent: "var(--chroma-blue-fg)",
  },
  "github-ci-failure-triage": {
    icon: WarningLinedIcon,
    accent: "var(--chroma-orange-fg)",
  },
  "technology-brief": {
    icon: SparklesLinedIcon,
    accent: "var(--chroma-orchid-fg)",
  },
  "workspace-weekly": {
    icon: CalendarLinedIcon,
    accent: "var(--chroma-blue-fg)",
  },
  "storage-check": { icon: HealthIcon, accent: "var(--chroma-green-fg)" },
  "daily-review": { icon: TaskIcon, accent: "var(--chroma-blue-fg)" },
  "site-observer": { icon: WebIcon, accent: "var(--chroma-green-fg)" },
  "data-digest": { icon: SpreadsheetFileIcon, accent: "var(--chroma-orange-fg)" },
  "repository-health": {
    icon: WorktreeLinedIcon,
    accent: "var(--chroma-orchid-fg)",
  },
  "quality-check": { icon: TerminalLinedIcon, accent: "var(--chroma-amber-fg)" },
  "change-review": { icon: FileCodeIcon, accent: "var(--chroma-blue-fg)" },
};

const fallbackVisual: TemplateVisual = {
  icon: ProductDocIcon,
  accent: "var(--text-secondary)",
};

function formatExampleCadence(
  t: DokodTranslateFn,
  frequency: AutomationFrequency,
  hour: number,
  excludedWeekdays?: readonly number[],
) {
  const time = `${String(hour).padStart(2, "0")}:00`;
  if (
    frequency === "daily" &&
    excludedWeekdays?.length === 2 &&
    excludedWeekdays.includes(0) &&
    excludedWeekdays.includes(6)
  ) {
    return t("automations.templates.cadence.weekdays", { time });
  }
  switch (frequency) {
    case "weekly":
      return t("automations.templates.cadence.weekly", { time });
    case "monthly":
      return t("automations.templates.cadence.monthly", { time });
    case "daily":
    default:
      return t("automations.templates.cadence.daily", { time });
  }
}

export function AutomationTemplates({ scene, onSceneChange, onPreloadEditor }: {
  scene: AutomationExampleSceneId;
  onSceneChange: (value: AutomationExampleSceneId) => void;
  onPreloadEditor?: () => void;
}) {
  const { t, locale } = useDokodI18n();
  const { service } = useAutomations();
  const automationsLoaded = isI18nNamespaceLoaded("automations", locale);
  useEffect(() => {
    if (automationsLoaded) return;
    void ensureI18nNamespaces(["automations"], locale).catch(() => undefined);
  }, [automationsLoaded, locale]);
  const examples = useMemo(() => {
    void locale;
    void t;
    return getAutomationExamples();
  }, [locale, t]);
  const scenes = useMemo<AutomationExampleSceneId[]>(
    () => [
      "all",
      ...Array.from(new Set(examples.map((example) => example.sceneId))),
    ],
    [examples],
  );
  const visible =
    scene === "all"
      ? examples
      : examples.filter((example) => example.sceneId === scene);
  const sceneIndicator = useSlidingIndicator(
    `${locale}:${scene}`,
    scenes.length,
  );

  return (
    <section
      className="automation-templates"
      aria-label={t("automations.templates.pageTitle")}
    >
      <div
        ref={sceneIndicator.containerRef}
        className="automation-scene-pills relative"
        role="group"
        aria-label={t("automations.templates.filterAria")}
      >
        {sceneIndicator.style ? (
          <span
            aria-hidden
            data-animated={sceneIndicator.animated ? "true" : undefined}
            style={sceneIndicator.style}
            className="dokod-sliding-indicator z-0 rounded-full bg-[var(--nav-active-bg)]"
          />
        ) : null}
        {scenes.map((item) => (
          <button
            key={item}
            type="button"
            className="automation-scene-pill relative z-10"
            data-active={scene === item || undefined}
            data-indicator-key={`${locale}:${item}`}
            data-sliding={sceneIndicator.style ? "true" : undefined}
            aria-pressed={scene === item}
            onClick={() => onSceneChange(item)}
          >
            {getAutomationExampleSceneLabel(item)}
          </button>
        ))}
      </div>
      <ul className="automation-template-grid dokod-page-grid-3">
        {visible.map((example) => {
          const { icon: Icon, accent } =
            templateVisuals[example.id] ?? fallbackVisual;
          const templateReady = Boolean(example.title && example.prompt);
          return (
            <li key={example.id}>
              <button
                type="button"
                className="automation-example"
                disabled={!templateReady}
                onMouseEnter={onPreloadEditor}
                onFocus={onPreloadEditor}
                onPointerDown={onPreloadEditor}
                onClick={() => {
                  if (!templateReady) return;
                  service.create(example.id);
                }}
              >
                <span className="automation-example-title">
                  <span
                    className="automation-icon-badge automation-icon-badge--sm"
                    aria-hidden
                  >
                    <Icon size={18} style={{ color: accent }} />
                  </span>
                  <strong>{example.title}</strong>
                </span>
                <span className="automation-example-summary">
                  {example.summary}
                  {example.repository && <span className="automation-example-repository">{t("automations.templates.repositoryHint")}</span>}
                </span>
                <span className="automation-example-footer">
                  <span className="automation-example-cadence tabular-nums">
                    {example.triggerKind === "github"
                      ? t("automations.page.triggerGitHub")
                      : formatExampleCadence(
                          t,
                          example.frequency,
                          example.hour,
                          example.excludedWeekdays,
                        )}
                  </span>
                  <span className="automation-example-action" aria-hidden>
                    <span>{t("automations.templates.useAction")}</span>
                    <ArrowRightIcon size={14} />
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
