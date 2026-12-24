// Turns data files into typed arrays away from the main thread.
import * as format from "./format.js";
onmessage = async ({ data: { id, reader, buffer, extra } }) => {
  try {
    const value = await format[reader](buffer, extra),
      move = new Set(),
      walk = (v) => {
        if (ArrayBuffer.isView(v)) move.add(v.buffer);
        else if (Array.isArray(v) && typeof v[0] === "object") v.forEach(walk);
        else if (v && typeof v === "object" && !Array.isArray(v)) Object.values(v).forEach(walk);
      };
    walk(value);
    postMessage({ id, value }, [...move]);
  } catch (e) {
    postMessage({ id, error: e.message });
  }
};
postMessage({ ready: true });
