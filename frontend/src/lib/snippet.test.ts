import { describe, expect, it } from "vitest";
import { parseSnippet } from "./snippet";

describe("parseSnippet", () => {
  it("returns plain text as a single unhighlighted part", () => {
    expect(parseSnippet("just some text")).toEqual([
      { text: "just some text", highlighted: false },
    ]);
  });

  it("returns no parts for an empty snippet", () => {
    expect(parseSnippet("")).toEqual([]);
  });

  it("splits text around one highlight", () => {
    expect(parseSnippet("reset your <mark>password</mark> today")).toEqual([
      { text: "reset your ", highlighted: false },
      { text: "password", highlighted: true },
      { text: " today", highlighted: false },
    ]);
  });

  it("handles multiple highlights including ones at the start and end", () => {
    expect(parseSnippet("<mark>one</mark> and <mark>two</mark>")).toEqual([
      { text: "one", highlighted: true },
      { text: " and ", highlighted: false },
      { text: "two", highlighted: true },
    ]);
  });

  it("leaves an unclosed mark tag as literal text", () => {
    expect(parseSnippet("before <mark>after")).toEqual([
      { text: "before <mark>after", highlighted: false },
    ]);
  });

  it("keeps other markup inside a highlight as literal text", () => {
    expect(parseSnippet("<mark><b>bold</b></mark>")).toEqual([
      { text: "<b>bold</b>", highlighted: true },
    ]);
  });

  it("does not treat a stray closing tag as a highlight", () => {
    expect(parseSnippet("a </mark> b <mark>c</mark>")).toEqual([
      { text: "a </mark> b ", highlighted: false },
      { text: "c", highlighted: true },
    ]);
  });
});
