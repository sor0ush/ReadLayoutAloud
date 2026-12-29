import type { ReadingMode, SegmentBlock } from "../../../../contracts/schema.ts";
import type { ExtractedDocument } from "../shared/protocol.ts";

const SAMPLE_PROSE =
  "Welcome to ReadLayout Aloud. Structured tables and formulas are turned into natural speech right inside Chrome.";

const SAMPLE_TABLE_HTML = `<table>
  <thead>
    <tr><th>Plan</th><th>Monthly</th><th>Storage</th></tr>
  </thead>
  <tbody>
    <tr><td>Starter</td><td>$12</td><td>10 GB</td></tr>
    <tr><td>Team</td><td>$29</td><td>100 GB</td></tr>
  </tbody>
</table>`;

const SAMPLE_TABLE_PLAIN = "Plan Monthly Storage | Starter $12 10 GB | Team $29 100 GB";
const SAMPLE_TABLE_BASELINE =
  "Here is a table comparing Plan, Monthly, and Storage. Starter is $12 with 10 GB. Team is $29 with 100 GB.";

export function createOnboardingSampleDocument(readingMode: ReadingMode): ExtractedDocument {
  const segments: SegmentBlock[] = [
    {
      segment_id: "sample-seg-1",
      doc_id: "readlayout-aloud-sample",
      order_index: 0,
      kind: "prose",
      raw_html: `<p>${SAMPLE_PROSE}</p>`,
      plain_text: SAMPLE_PROSE,
      reading_mode: readingMode,
      row_count: null,
      char_count: SAMPLE_PROSE.length,
      surrounding_context: {
        document_title: "ReadLayout Aloud Sample",
        heading_path: ["Quick voice check"],
        preceding_text: null,
        following_text: SAMPLE_TABLE_PLAIN,
        caption: null,
      },
    },
    {
      segment_id: "sample-seg-2",
      doc_id: "readlayout-aloud-sample",
      order_index: 1,
      kind: "table",
      raw_html: SAMPLE_TABLE_HTML,
      plain_text: SAMPLE_TABLE_PLAIN,
      reading_mode: readingMode,
      row_count: 2,
      char_count: SAMPLE_TABLE_PLAIN.length,
      surrounding_context: {
        document_title: "ReadLayout Aloud Sample",
        heading_path: ["Quick voice check"],
        preceding_text: SAMPLE_PROSE,
        following_text: null,
        caption: "Q3 plan comparison",
      },
    },
  ];

  return {
    docId: "readlayout-aloud-sample",
    title: "ReadLayout Aloud Sample",
    url: "",
    sourceMode: "article",
    segments,
    baselineSpokenBySegId: {
      "sample-seg-1": SAMPLE_PROSE,
      "sample-seg-2": SAMPLE_TABLE_BASELINE,
    },
    startIndex: 0,
    pageLang: "en",
    detectedLanguage: "en",
    stats: {
      filteredNoiseNodes: 0,
      structuredBlocks: 1,
    },
  };
}
