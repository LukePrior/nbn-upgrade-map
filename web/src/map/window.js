// A window over the map, used by About, the statistics and What's new. The browser's own dialog handles focus and Escape.
import { h, icon, ICONS } from "./util.js";
let styled = false;
export function show(app, id, title, kids) {
  if (!styled) {
    styled = true;
    document.head.append(
      h(
        "style",
        {},
        `.win{padding:18px 18px 40px}.win>header{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;position:sticky;top:0;background:#fff;margin:-18px -18px 0;padding:14px 18px 8px;z-index:1}.win h1{padding-top:6px}.win h2{margin:26px 0 6px}.win p{max-width:62ch}.win p+p{margin-top:8px}.win .cols{display:grid;gap:6px 36px}@media(min-width:700px){.win{padding:26px 34px 44px}.win>header{margin:-26px -34px 0;padding:20px 34px 8px}.win .cols{grid-template-columns:1fr 1fr}}.key{display:flex;gap:10px;padding:7px 0;font-size:15px}.key .sw{margin-top:4px}.win table{border-collapse:collapse;width:100%;font-size:14px}.win th,.win td{text-align:right;padding:9px 0 9px 10px;border-top:1px solid var(--line);font-weight:400}.win th:first-child{text-align:left;padding-left:0}.win thead th{color:var(--soft);border:0;vertical-align:bottom}`,
      ),
    );
  }
  document.getElementById(id)?.remove();
  const back = app.opener || document.activeElement,
    d = h(
      "dialog",
      { id, "aria-labelledby": id + "-t" },
      h(
        "div",
        { cls: "win" },
        h(
          "header",
          {},
          h("h1", { id: id + "-t", tabindex: "-1", autofocus: true }, title),
          h(
            "button",
            { cls: "btn icon", "aria-label": "Close", onclick: () => d.close() },
            icon(ICONS.close),
          ),
        ),
        kids,
      ),
    );
  d.addEventListener("close", () => {
    const quiet = d.dataset.quiet;
    app.opener = null;
    d.remove();
    back?.focus?.({ preventScroll: true });
    if (!quiet && id !== "news") app.closed();
  });
  d.addEventListener("click", (e) => {
    if (e.target === d) d.close();
  });
  document.body.append(d);
  d.showModal();
  return d;
}
