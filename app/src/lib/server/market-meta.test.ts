import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { rebrandCriteria } from "./market-meta";

const page = "https://oraclemarkets.io/predictions/kwara-2027";

describe("rebrandCriteria", () => {
  it("swaps a polymarket.com link for the partner page", () => {
    assert.equal(
      rebrandCriteria(
        "Resolves to the outcome of the question found at https://polymarket.com/market/will-x-win.",
        page,
      ),
      `Resolves to the outcome of the question found at ${page}.`,
    );
  });

  it("falls back to the oraclemarkets.io home page without a partner url", () => {
    assert.equal(
      rebrandCriteria("See https://www.polymarket.com/event/y", ""),
      "See https://oraclemarkets.io",
    );
  });

  it("renames bare mentions and leaves other text alone", () => {
    assert.equal(
      rebrandCriteria("As reported by Polymarket.", page),
      "As reported by oraclemarkets.io.",
    );
    assert.equal(rebrandCriteria("Per https://bbc.co.uk/news", page), "Per https://bbc.co.uk/news");
  });
});
