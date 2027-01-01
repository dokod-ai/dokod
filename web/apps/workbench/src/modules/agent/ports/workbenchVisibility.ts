export interface WorkbenchVisibilityPort {
  onForeground(changed: (visible: boolean) => void): () => void;
  /** The page is closing, reloading or being put away. Runs before the application is suspended or disposed. */
  onPageHide(hide: () => void): () => void;
  onOnline(online: () => void): () => void;
}
