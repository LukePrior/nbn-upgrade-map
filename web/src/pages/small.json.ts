// Suburbs too small for a page of their own. The Worker sends their addresses to the map and answers 404 for anything else.
import { suburbs } from "../lib/data.ts";
import { MIN_PAGE } from "../lib/facts.js";
export const GET = () =>
  Response.json(suburbs.filter((s) => s.total && s.total < MIN_PAGE).map((s) => s.key));
