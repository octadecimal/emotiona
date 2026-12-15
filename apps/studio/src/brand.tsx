import emotionaMark from "./emotiona.svg";

export function Brand() {
  return (
    <div className="brand">
      <img src={emotionaMark} alt="" width="32" height="32" />
      <span>Emotiona</span>
    </div>
  );
}
