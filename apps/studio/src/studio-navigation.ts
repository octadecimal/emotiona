import { createContext, useContext } from "react";

export interface StudioNavigation {
  runNavHost: HTMLElement | null;
  stickyHeight: number;
}

export const StudioNavigationContext = createContext<StudioNavigation>({
  runNavHost: null,
  stickyHeight: 0,
});

export function useStudioNavigation(): StudioNavigation {
  return useContext(StudioNavigationContext);
}
