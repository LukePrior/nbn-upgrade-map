export const SITE = "https://nbn.lukeprior.com";
/** Where share pictures are fetched from: the test site has to point at itself, and the beta (PICTURES_AT) at the beta. */
export const PICTURES = `${process.env.NBN_PICTURES || process.env.PICTURES_AT || SITE}/data/v3/share`;
// The bar and the dots: fibre, can order, coming, building can apply, none planned, unknown
export const ROW_COLOURS = ["#1d7044", "#1557ff", "#6f9df8", "#e7edff", "#bfb7a9", "#fff"];
export const escape = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
