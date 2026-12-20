import { createContext, useContext } from "react";
import type { ReactNode } from "react";

export const PreviewViewer = createContext("");

export function useStudioViewer() {
  return useContext(PreviewViewer);
}

export function StudioViewerProvider({
  viewer,
  children,
}: {
  viewer: string;
  children: ReactNode;
}) {
  return (
    <PreviewViewer.Provider value={viewer}>{children}</PreviewViewer.Provider>
  );
}
