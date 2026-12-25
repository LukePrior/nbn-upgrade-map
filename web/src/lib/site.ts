export const SITE = "https://nbn.lukeprior.com";
/** Where share pictures are fetched from: the test site has to point at itself, and the beta (PICTURES_AT) at the beta. */
export const PICTURES = `${process.env.NBN_PICTURES || process.env.PICTURES_AT || SITE}/data/v3/share`;
export const escape = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
