import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { render } from "@/test-utils/render";

import { KpiStrip } from "./kpi-strip";

afterEach(cleanup);

test("renders KPI values with data-kpi markers", () => {
  render(
    <KpiStrip
      items={[
        { label: "Waiting for you", value: 3, hot: true },
        { label: "Agents running", value: 1 },
      ]}
    />,
  );
  expect(
    document.querySelector('[data-kpi="Waiting for you"]'),
  ).toHaveTextContent("3");
  expect(
    document.querySelector('[data-kpi="Agents running"]'),
  ).toHaveTextContent("1");
});

test("links KPI cells when href is set", () => {
  render(
    <KpiStrip
      items={[
        {
          label: "Open issues",
          value: 4,
          href: "/board",
          linkLabel: "View board",
        },
      ]}
    />,
  );
  expect(screen.getByRole("link", { name: "View board" })).toHaveAttribute(
    "href",
    "/board",
  );
  expect(document.querySelector('[data-kpi="Open issues"]')).toHaveTextContent(
    "4",
  );
});
