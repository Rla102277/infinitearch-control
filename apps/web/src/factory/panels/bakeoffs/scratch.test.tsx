import * as Result from "effect/Result";
import { renderToStaticMarkup } from "react-dom/server";
import { it } from "vite-plus/test";

import { decodeFactoryStatus } from "../../types";
import fixture from "../../fixtures/factory-status.synthetic.json";
import { BakeoffsPanel } from "../BakeoffsPanel";

it("logs the html", () => {
  const FIXTURE = Result.getOrThrow(decodeFactoryStatus(JSON.stringify(fixture)));
  const html = renderToStaticMarkup(<BakeoffsPanel status={FIXTURE} now={FIXTURE.capturedAt} />);
  console.log(html);
});
