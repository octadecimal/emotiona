import emotionaMark from "./emotiona.svg?no-inline";

export function Brand({
  onClick,
}: {
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
}) {
  const brand = (
    <>
      <img src={emotionaMark} alt="" width="32" height="32" />
      <span>Emotiona</span>
    </>
  );

  if (onClick)
    return (
      <button
        className="brand brand-button"
        type="button"
        aria-label="Emotiona Studio home"
        onClick={onClick}
      >
        {brand}
      </button>
    );

  return <div className="brand">{brand}</div>;
}
