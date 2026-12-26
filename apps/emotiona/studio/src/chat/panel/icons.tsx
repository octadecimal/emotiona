import { StrokeIcon } from "../../stage-kit/icons";

const icon = (path: string) =>
  function ChatGlyph({ size = 14 }: { size?: number }) {
    return (
      <StrokeIcon size={size}>
        <path d={path} />
      </StrokeIcon>
    );
  };

export const ChatIcon = icon("M5 5h14v11H10l-5 4z M8.5 9h7 M8.5 12h4");
export const SendIcon = icon("M5 12h14 M13 6l6 6-6 6");
export const UpIcon = icon("m6 15 6-6 6 6");
export const DownIcon = icon("m6 9 6 6 6-6");
export const CheckIcon = icon("m5 12.5 4.5 4.5L19 7.5");
export const DashIcon = icon("M7 12h10");
export const AttentionIcon = icon("M12 6v7 M12 17.5v.5");
export const InfoIcon = icon(
  "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 11v5 M12 8v.5",
);
export const PlusIcon = icon("M12 5v14 M5 12h14");
export const CloseIcon = icon("M6 6l12 12 M18 6 6 18");
export const UndoIcon = icon("M9 7 4 12l5 5 M4 12h10a6 6 0 0 1 6 6");
export const RedoIcon = icon("m15 7 5 5-5 5 M20 12H10a6 6 0 0 0-6 6");
export const ArrowIcon = icon("M5 12h14 M13 6l6 6-6 6");
export const PinIcon = icon("M9 4h6l-1 6 3 3v1H7v-1l3-3z M12 14v6");
export const EyeIcon = icon(
  "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z",
);
export const LinkIcon = icon(
  "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
);
export const BackIcon = icon("m15 6-6 6 6 6");
