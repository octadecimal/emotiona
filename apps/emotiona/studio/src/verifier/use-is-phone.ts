import { useEffect, useState } from "react";

const PHONE_MEDIA_QUERY = "(max-width: 640px)";

function readIsPhone(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia(PHONE_MEDIA_QUERY).matches;
}

export function useIsPhone(): boolean {
  const [isPhone, setIsPhone] = useState<boolean>(readIsPhone);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const media = window.matchMedia(PHONE_MEDIA_QUERY);
    setIsPhone(media.matches);
    const onChange = (event: MediaQueryListEvent): void => {
      setIsPhone(event.matches);
    };
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    }
    return undefined;
  }, []);

  return isPhone;
}
