export interface WorkbenchPreferences {
  /** Account-scoped order for the owned Workspace rail. */
  workspaceOrder?: string[];
  /** Account-scoped order for the installed Agent rail. */
  agentOrder?: string[];
  /** Developer option: personal Router Threads also appear in the Tasks directory. */
  showRouterThreads?: boolean;
}

export interface WorkbenchPreferencesPort {
  read(): WorkbenchPreferences;
  write(preferences: WorkbenchPreferences): void;
}
