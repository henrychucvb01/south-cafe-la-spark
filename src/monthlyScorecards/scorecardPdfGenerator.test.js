import { scorecardPageRanges } from "./scorecardPdfGenerator";

test("keeps scorecard panels together in the three landscape page groups", () => {
  const sections = [
    { top: 12, bottom: 142 },
    { top: 164, bottom: 620 },
    { top: 642, bottom: 875 },
    { top: 897, bottom: 1160 },
    { top: 1182, bottom: 1390 },
    { top: 1412, bottom: 1875 },
    { top: 1897, bottom: 2070 },
  ];
  expect(scorecardPageRanges(sections)).toEqual([
    { top: 12, bottom: 620 },
    { top: 642, bottom: 1390 },
    { top: 1412, bottom: 2070 },
  ]);
});

test("starts another page if a panel would overflow", () => {
  const sections = Array.from({ length: 6 }, (_, index) => ({
    top: index * 500,
    bottom: index * 500 + 480,
  }));
  expect(scorecardPageRanges(sections)).toEqual(sections);
});
