import { createContext } from "react";
import type { AccountCenterSession } from "../../application/accountCenterSession";

// In its own file so that a hot update of the components keeps it: a second
// context would leave an open page without its session.
export const CenterContext = createContext<AccountCenterSession | null>(null);
