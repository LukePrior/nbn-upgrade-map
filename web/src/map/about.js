// About, in a window over the map. The words live on the /about/ page (components/About.astro), so there is one copy.
import { h } from "./util.js";
import { show } from "./window.js";
let words = null;
export async function open(app) {
  try {
    words ??= await fetch("/about/").then(async (r) => {
      if (!r.ok) throw new Error("About " + r.status);
      return new DOMParser().parseFromString(await r.text(), "text/html").querySelector("article").innerHTML;
    });
  } catch {
    return void (location.href = "/about/");
  }
  const text = h("div", { cls: "about" });
  text.innerHTML = words; // our own page
  show(app, "about", "About this map", [text]).style.maxWidth = "min(680px,100vw)";
}
