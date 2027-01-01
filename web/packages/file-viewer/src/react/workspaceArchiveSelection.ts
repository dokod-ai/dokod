export function shouldStartArchiveSelection(input: {
  readonly failed: boolean;
  readonly loaded: boolean;
  readonly loading: boolean;
  readonly nextPath: string;
  readonly selectedPath: string | null;
}): boolean {
  if (input.loading) return false;
  if (input.nextPath !== input.selectedPath) return true;
  return input.failed || !input.loaded;
}
