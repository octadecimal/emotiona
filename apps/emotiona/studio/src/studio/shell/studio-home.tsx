import mark from "../../emotiona.svg?no-inline";

export function StudioHome({
  iconOnly = false,
  onGoToWelcome,
}: {
  iconOnly?: boolean;
  onGoToWelcome: ((trigger: HTMLButtonElement) => void) | undefined;
}) {
  const className = iconOnly ? "studio-shell-ptop-mark" : "studio-shell-brand";
  const size = iconOnly ? 24 : 22;
  const content = (
    <>
      <img src={mark} alt="" width={size} height={size} />
      {!iconOnly && <span>Emotiona</span>}
    </>
  );
  return onGoToWelcome ? (
    <button
      type="button"
      className={className}
      aria-label="Emotiona Studio home"
      onClick={(event) => onGoToWelcome(event.currentTarget)}
    >
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
}
