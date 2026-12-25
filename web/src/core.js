// The words and lists the pages and the map share: statuses, connection types, what an address card says.
export const KINDS = [
  {
    id: "fibre",
    label: "Has fibre",
    colour: "#0b6b3a",
    help: "Full fibre (FTTP) is already connected here.",
  },
  {
    id: "ready",
    label: "Can order fibre now",
    colour: "#35b56a",
    help: "NBN lists this address as eligible to order a fibre upgrade.",
  },
  {
    id: "building",
    label: "Fibre being built",
    colour: "#7fd6c2",
    help: "NBN is building, or has finished building, fibre here.",
  },
  {
    id: "planned",
    label: "Fibre planned",
    colour: "#4aa3df",
    help: "NBN plans a fibre upgrade. Target dates may change.",
  },
  {
    id: "apartment",
    label: "Building can apply",
    colour: "#8f7ae0",
    help: "The apartment building has to apply for fibre. Nothing is scheduled.",
  },
  { id: "hfc", label: "HFC", colour: "#f2b705", help: "Pay-TV style cable. No fibre upgrade is listed." },
  { id: "fttc", label: "FTTC", colour: "#ee8a1d", help: "Fibre to the curb. No fibre upgrade is listed." },
  {
    id: "fttn",
    label: "FTTN/FTTB",
    colour: "#d6352b",
    help: "Fibre to a street cabinet or basement, then copper. No fibre upgrade is listed.",
  },
  {
    id: "wireless",
    label: "Fixed wireless",
    colour: "#b0578d",
    help: "NBN fixed wireless. No fibre upgrade is listed.",
  },
  {
    id: "satellite",
    label: "Satellite",
    colour: "#6b4a3a",
    help: "Sky Muster satellite. No fibre upgrade is listed.",
  },
  { id: "unknown", label: "Unknown", colour: "#8a8f98", help: "NBN hasn't told us the technology." },
];
export const TECHS = ["FTTP", "HFC", "FTTC", "FTTN", "FTTB", "WIRELESS", "SATELLITE", "NULL"];
export const TECH_NAMES = {
  FTTP: "full fibre (FTTP)",
  HFC: "HFC cable",
  FTTC: "fibre to the curb (FTTC)",
  FTTN: "fibre to the node (FTTN)",
  FTTB: "fibre to the building (FTTB)",
  WIRELESS: "fixed wireless",
  SATELLITE: "satellite",
  NULL: "an unknown technology",
};
export const titleCase = (s) =>
  s
    .toLowerCase()
    .replace(/(^|[\s\-/])([a-z])/g, (m, a, b) => a + b.toUpperCase())
    .replace(/\b([ODL]'|Mc)([a-z])/g, (m, a, b) => a + b.toUpperCase())
    .replace(/ (Of( The)?|And)(?= )/g, (m) => m.toLowerCase()) // Bells Line of Road
    .replace(/ I[iv]i?\b/g, (m) => m.toUpperCase()); // Queen Elizabeth II Avenue

// The plain-English answer for one address. tone: yes | soon | maybe | no
export function answer(a) {
  const has = TECH_NAMES[a.tech],
    due = a.quarter
      ? `NBN's target is ${a.quarter.replace(/^(\w+) /, (m, q) => ({ Mar: "January–March", Jun: "April–June", Sep: "July–September", Dec: "October–December" })[q] + " ")}, and dates can change.`
      : "NBN hasn't given a date.";
  switch (KINDS[a.kind].id) {
    case "fibre":
      return {
        tone: "yes",
        headline: "Yes, you already have fibre",
        detail: "This address is on full fibre (FTTP), the fastest NBN connection.",
      };
    case "ready":
      return {
        tone: "yes",
        headline: "Yes, you can order fibre now",
        detail: `You're on ${has} today. NBN lists this address as eligible for a fibre upgrade, which you order through an internet provider.`,
      };
    case "building":
      return {
        tone: "soon",
        headline: "Fibre is on its way",
        detail:
          `You're on ${has} today. NBN's fibre build here is under way or finished. ${a.quarter ? due : ""}`.trim(),
      };
    case "planned":
      return {
        tone: "soon",
        headline: "Not yet, but fibre is planned",
        detail: `You're on ${has} today. ${due}`,
      };
    case "apartment":
      return {
        tone: "maybe",
        headline: "Maybe, if your building applies",
        detail: `You're on ${has} today. The owners corporation or building manager has to apply for fibre. Nothing is scheduled yet.`,
      };
    case "unknown":
      return {
        tone: "maybe",
        headline: "We don't know yet",
        detail: "NBN hasn't told us what this address uses. Check with NBN directly.",
      };
    default:
      return {
        tone: "no",
        headline: "Not yet, and none is planned",
        detail: `You're on ${has}. NBN doesn't list a fibre upgrade for this address.`,
      };
  }
}
export const NBN_CHECK_URL = "https://www.nbnco.com.au/check-address";
