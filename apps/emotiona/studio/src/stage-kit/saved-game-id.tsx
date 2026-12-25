import { createContext, useContext } from "react";
import type { ReactNode } from "react";

// Kept apart from the host so that shared symbol views can read the saved game
// without importing the shell, tour, and stage modules that also render them.
const StudioSavedGameId = createContext<string | undefined>(undefined);

export function useStudioSavedGameId() {
  return useContext(StudioSavedGameId);
}

export function StudioSavedGameIdProvider({
  gameId,
  children,
}: {
  gameId: string | undefined;
  children: ReactNode;
}) {
  return (
    <StudioSavedGameId.Provider value={gameId}>
      {children}
    </StudioSavedGameId.Provider>
  );
}
