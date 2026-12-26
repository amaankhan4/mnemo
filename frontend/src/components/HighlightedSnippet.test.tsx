import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import HighlightedSnippet from "./HighlightedSnippet";

describe("HighlightedSnippet", () => {
  it("renders marks as elements and leaves everything else as escaped text", () => {
    const snippet =
      'Hello <mark>world</mark> <img src=x onerror="alert(1)"> <script>alert(2)</script>';
    const { container } = render(<HighlightedSnippet text={snippet} />);

    const marks = container.querySelectorAll("mark");
    expect(marks).toHaveLength(1);
    expect(marks[0].textContent).toBe("world");
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(container.textContent).toContain("<script>alert(2)</script>");
  });
});
