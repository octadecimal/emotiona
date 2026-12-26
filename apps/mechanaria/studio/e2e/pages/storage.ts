import { gameFileStorage } from "../../src/storage.ts";

// Each press saves the game with a longer title, based on what the page has read.
const show = document.querySelector("output");
const button = document.querySelector("button");
if (!show || !button) throw new Error("The page has lost its elements.");

const opened = await gameFileStorage.open();
let { version } = opened;
let title = "Tried";
button.addEventListener("click", () => {
  title += "!";
  void gameFileStorage
    .save({ ...(opened.document as object), title }, version)
    .then(async (saved) => {
      if (saved.saved) version = saved.version;
      const { document: now } = await gameFileStorage.open();
      const inFile = (now as { title: string }).title;
      show.textContent = `${saved.saved ? "saved" : saved.why}: ${inFile}`;
    });
});
show.textContent = "opened";
