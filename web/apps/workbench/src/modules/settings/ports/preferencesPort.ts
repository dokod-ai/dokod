import type { Preferences } from "../domain/preferences";

export interface PreferencesPort {
  read(): Preferences;
  save(preferences: Preferences): void;
  apply(preferences: Preferences): void;
}
