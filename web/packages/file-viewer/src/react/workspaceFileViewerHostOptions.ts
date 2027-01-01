export type WorkspaceFileViewerVariant = "card" | "embedded" | "window";
export type WorkspaceFileViewerTheme = "dark" | "light";

export function createWorkspaceFileViewerHostOptions(
  variant: WorkspaceFileViewerVariant = "embedded",
  theme: WorkspaceFileViewerTheme = "light"
) {
  if (variant === "window") {
    return {
      fit: {
        mode: "contain" as const,
        padding: 24,
        resize: "always" as const
      },
      text: { toolbar: false },
      theme,
      toolbar: false
    };
  }
  if (variant === "card") {
    return {
      pdf: {
        navigation: false,
        thumbnails: false,
        toolbar: false
      },
      text: { toolbar: false },
      theme,
      toolbar: false
    };
  }
  return {
    text: { toolbar: false },
    theme,
    toolbar: false
  };
}

export function resolveWorkspaceFileViewerTheme(input: {
  readonly configuredTheme?: string;
  readonly systemPrefersDark: boolean;
}): WorkspaceFileViewerTheme {
  if (input.configuredTheme === "dark" || input.configuredTheme === "light") {
    return input.configuredTheme;
  }
  return input.systemPrefersDark ? "dark" : "light";
}
