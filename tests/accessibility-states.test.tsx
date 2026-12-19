import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { EmptyState } from "@/components/EmptyState";
import { ErrorBlock } from "@/components/ErrorBlock";

describe("accessible async states", () => {
  it("announces empty results politely", () => {
    const html = renderToStaticMarkup(<EmptyState title="No results" />);

    expect(html).toContain('role="status"');
    expect(html).toContain("No results");
  });

  it("announces errors assertively and exposes a retry button", () => {
    const html = renderToStaticMarkup(<ErrorBlock onRetry={() => undefined} />);

    expect(html).toContain('role="alert"');
    expect(html).toContain('type="button"');
    expect(html).toContain("إعادة المحاولة");
  });
});
