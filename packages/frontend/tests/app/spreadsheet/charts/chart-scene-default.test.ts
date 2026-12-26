// @vitest-environment dom-free
import { expect, it } from 'vitest';
import { createWorksheet, writeWorksheetCell } from '@wafflebase/sheets';
import type { SheetChart, SpreadsheetDocument } from '@/types/worksheet';
import {
  buildChartScene,
  chartSceneToElement,
} from '@/app/spreadsheet/charts/chart-scene';

/**
 * What charts without any of `ChartOptions` give the engine, written down
 * before those options were there. Charts in people's documents are drawn from
 * it, so a change here is one they see.
 */

const POSITIVE = [
  ['Month', 'Revenue', 'Cost', 'Margin'],
  ['Jan', '100', '60', '0.4'],
  ['Feb', '200', '', '0.55'],
  ['Mar', '150', '70', '0.3'],
];
const MIXED = [
  ['X', 'A', 'B', 'C'],
  ['1', '-5', '-1', ''],
  ['2', '10', '-2', '4'],
  ['4', '3', '-9', ''],
];

function draw(data: string[][], over: Partial<SheetChart>) {
  const sheet = createWorksheet();
  data.forEach((row, r) =>
    row.forEach((v, c) => {
      if (v) writeWorksheetCell(sheet, { r: r + 1, c: c + 1 }, { v });
    }),
  );
  const root: SpreadsheetDocument = {
    tabs: { t: { id: 't', name: 'Data', type: 'sheet' } },
    tabOrder: ['t'],
    sheets: { t: sheet },
  };
  const chart: SheetChart = {
    id: 'c',
    type: 'bar',
    sourceTabId: 't',
    sourceRange: 'A1:D4',
    anchor: 'F1',
    offsetX: 0,
    offsetY: 0,
    width: 400,
    height: 300,
    ...over,
  };
  return chartSceneToElement(buildChartScene(root, chart), {
    text: '#111111',
    muted: '#777777',
    grid: '#dddddd',
    background: '#ffffff',
    resolve: (css) => (css.startsWith('#') ? css : '#336699'),
  });
}

const srgb = (value: string) => ({ kind: 'srgb', value });

it('draws bars and a line on two axes as ever', () => {
  expect(
    draw(POSITIVE, {
      showDataLabels: true,
      type: 'bar',
      lineColumns: ['D'],
      rightAxisColumns: ['D'],
    }),
  ).toEqual({
    data: {
      kind: 'column',
      legend: 'bottom',
      categories: ['Jan', 'Feb', 'Mar'],
      series: [
        { name: 'Revenue', values: [100, 200, 150], color: srgb('#336699') },
        { name: 'Cost', values: [60, null, 70], color: srgb('#336699') },
        { name: 'Margin', values: [0.4, 0.55, 0.3], color: srgb('#336699') },
      ],
    },
    format: {
      text: { size: 9, color: srgb('#777777') },
      legend: { text: { color: srgb('#111111') } },
      plots: [
        {
          type: 'bar',
          horizontal: false,
          gapWidth: 50,
          series: [
            {
              index: 0,
              labels: {
                value: true,
                numberFormat: 'series:0',
                position: 'outEnd',
                fill: { ...srgb('#ffffff'), alpha: 0.7 },
                text: { color: srgb('#111111') },
              },
            },
            {
              index: 1,
              labels: {
                value: true,
                numberFormat: 'series:1',
                position: 'outEnd',
                fill: { ...srgb('#ffffff'), alpha: 0.7 },
                text: { color: srgb('#111111') },
              },
            },
          ],
        },
        {
          type: 'line',
          axes: 1,
          series: [
            {
              index: 2,
              line: { color: srgb('#336699'), width: 2 },
              points: [],
              labels: {
                value: true,
                numberFormat: 'series:2',
                position: 't',
                fill: { ...srgb('#ffffff'), alpha: 0.7 },
                text: { color: srgb('#111111') },
              },
            },
          ],
        },
      ],
      axes: [
        {
          category: {
            type: 'category',
            hidden: false,
            tickLabels: 'low',
            tickMarks: 'none',
            line: { color: srgb('#dddddd'), width: 1 },
            reversed: false,
          },
          value: {
            type: 'value',
            tickMarks: 'none',
            line: null,
            min: 0,
            numberFormat: 'series:0',
            gridlines: { color: srgb('#dddddd'), width: 1 },
          },
        },
        {
          category: {
            type: 'category',
            hidden: true,
            tickLabels: 'low',
            tickMarks: 'none',
            line: { color: srgb('#dddddd'), width: 1 },
            reversed: false,
          },
          value: {
            type: 'value',
            tickMarks: 'none',
            line: null,
            min: 0,
            numberFormat: 'series:2',
            crosses: 'max',
          },
        },
      ],
    },
  });
});

it('draws stacked horizontal bars as ever', () => {
  expect(
    draw(MIXED, {
      horizontal: true,
      type: 'bar',
      stacking: 'stacked',
      showGridlines: false,
      legendPosition: 'none',
    }),
  ).toEqual({
    data: {
      kind: 'column',
      legend: 'none',
      categories: ['1', '2', '4'],
      series: [
        { name: 'A', values: [-5, 10, 3], color: srgb('#336699') },
        { name: 'B', values: [-1, -2, -9], color: srgb('#336699') },
        { name: 'C', values: [null, 4, null], color: srgb('#336699') },
      ],
    },
    format: {
      text: { size: 9, color: srgb('#777777') },
      legend: { text: { color: srgb('#111111') } },
      plots: [
        {
          type: 'bar',
          horizontal: true,
          grouping: 'stacked',
          gapWidth: 50,
          overlap: 100,
          series: [{ index: 0 }, { index: 1 }, { index: 2 }],
        },
      ],
      axes: [
        {
          category: {
            type: 'category',
            hidden: false,
            tickLabels: 'low',
            tickMarks: 'none',
            line: { color: srgb('#dddddd'), width: 1 },
            reversed: true,
          },
          value: {
            type: 'value',
            tickMarks: 'none',
            line: null,
            numberFormat: 'series:0',
            crosses: 'max',
          },
        },
      ],
    },
  });
});

it('draws an area chart of shares as ever', () => {
  expect(
    draw(POSITIVE, { showDataLabels: true, type: 'area', stacking: 'percent' }),
  ).toEqual({
    data: {
      kind: 'area',
      legend: 'bottom',
      categories: ['Jan', 'Feb', 'Mar'],
      series: [
        { name: 'Revenue', values: [100, 200, 150], color: srgb('#336699') },
        { name: 'Cost', values: [60, null, 70], color: srgb('#336699') },
        { name: 'Margin', values: [0.4, 0.55, 0.3], color: srgb('#336699') },
      ],
    },
    format: {
      text: { size: 9, color: srgb('#777777') },
      legend: { text: { color: srgb('#111111') }, hidden: [0, 1, 2] },
      plots: [
        {
          type: 'area',
          grouping: 'percentStacked',
          series: [
            {
              index: 0,
              fill: { ...srgb('#336699'), alpha: 0.2 },
              labels: {
                value: true,
                numberFormat: 'series:0',
                position: 'ctr',
                fill: { ...srgb('#ffffff'), alpha: 0.7 },
                text: { color: srgb('#111111') },
              },
            },
            {
              index: 1,
              fill: { ...srgb('#336699'), alpha: 0.2 },
              labels: {
                value: true,
                numberFormat: 'series:1',
                position: 'ctr',
                fill: { ...srgb('#ffffff'), alpha: 0.7 },
                text: { color: srgb('#111111') },
              },
            },
            {
              index: 2,
              fill: { ...srgb('#336699'), alpha: 0.2 },
              labels: {
                value: true,
                numberFormat: 'series:2',
                position: 'ctr',
                fill: { ...srgb('#ffffff'), alpha: 0.7 },
                text: { color: srgb('#111111') },
              },
            },
          ],
        },
        {
          type: 'line',
          grouping: 'percentStacked',
          series: [
            {
              index: 0,
              line: { color: srgb('#336699'), width: 2 },
              points: [],
            },
            {
              index: 1,
              line: { color: srgb('#336699'), width: 2 },
              points: [
                {
                  index: 0,
                  marker: {
                    symbol: 'circle',
                    size: 5,
                    fill: srgb('#336699'),
                    line: null,
                  },
                },
                {
                  index: 2,
                  marker: {
                    symbol: 'circle',
                    size: 5,
                    fill: srgb('#336699'),
                    line: null,
                  },
                },
              ],
            },
            {
              index: 2,
              line: { color: srgb('#336699'), width: 2 },
              points: [],
            },
          ],
        },
      ],
      axes: [
        {
          category: {
            type: 'category',
            hidden: false,
            tickLabels: 'low',
            tickMarks: 'none',
            line: { color: srgb('#dddddd'), width: 1 },
            reversed: false,
          },
          value: {
            type: 'value',
            tickMarks: 'none',
            line: null,
            min: 0,
            between: true,
            gridlines: { color: srgb('#dddddd'), width: 1 },
          },
        },
      ],
    },
  });
});

it('draws a scatter chart as ever', () => {
  expect(draw(MIXED, { showDataLabels: true, type: 'scatter' })).toEqual({
    data: {
      kind: 'line',
      legend: 'bottom',
      categories: [],
      series: [
        { name: 'A', values: [-5, 10, 3], color: srgb('#336699') },
        { name: 'B', values: [-1, -2, -9], color: srgb('#336699') },
        { name: 'C', values: [null, 4, null], color: srgb('#336699') },
      ],
    },
    format: {
      text: { size: 9, color: srgb('#777777') },
      legend: { text: { color: srgb('#111111') } },
      plots: [
        {
          type: 'scatter',
          series: [
            {
              index: 0,
              x: [1, 2, 4],
              line: null,
              marker: {
                symbol: 'circle',
                size: 5,
                fill: srgb('#336699'),
                line: null,
              },
              labels: {
                value: true,
                numberFormat: 'series:0',
                position: 't',
                fill: { ...srgb('#ffffff'), alpha: 0.7 },
                text: { color: srgb('#111111') },
              },
            },
            {
              index: 1,
              x: [1, 2, 4],
              line: null,
              marker: {
                symbol: 'circle',
                size: 5,
                fill: srgb('#336699'),
                line: null,
              },
              labels: {
                value: true,
                numberFormat: 'series:1',
                position: 't',
                fill: { ...srgb('#ffffff'), alpha: 0.7 },
                text: { color: srgb('#111111') },
              },
            },
            {
              index: 2,
              x: [1, 2, 4],
              line: null,
              marker: {
                symbol: 'circle',
                size: 5,
                fill: srgb('#336699'),
                line: null,
              },
              labels: {
                value: true,
                numberFormat: 'series:2',
                position: 't',
                fill: { ...srgb('#ffffff'), alpha: 0.7 },
                text: { color: srgb('#111111') },
              },
            },
          ],
        },
      ],
      axes: [
        {
          category: {
            type: 'value',
            hidden: false,
            tickLabels: 'low',
            tickMarks: 'none',
            line: { color: srgb('#dddddd'), width: 1 },
            reversed: false,
            min: 0,
            numberFormat: 'series:0',
            gridlines: { color: srgb('#dddddd'), width: 1 },
          },
          value: {
            type: 'value',
            tickMarks: 'none',
            line: null,
            numberFormat: 'series:0',
            gridlines: { color: srgb('#dddddd'), width: 1 },
          },
        },
      ],
    },
  });
});

it('draws a donut as ever', () => {
  expect(
    draw(POSITIVE, { donut: true, showDataLabels: true, type: 'pie' }),
  ).toEqual({
    data: {
      kind: 'pie',
      legend: 'right',
      categories: ['Jan', 'Feb', 'Mar'],
      series: [{ values: [100, 200, 150] }],
    },
    format: {
      text: { size: 9, color: srgb('#777777') },
      legend: { text: { color: srgb('#111111') } },
      axes: [],
      plots: [
        {
          type: 'doughnut',
          varyColors: true,
          holeSize: 55,
          labels: { percent: true, position: 'outEnd' },
          series: [
            {
              index: 0,
              line: { color: srgb('#ffffff'), width: 1 },
              points: [
                {
                  index: 0,
                  fill: srgb('#336699'),
                  labels: { text: { color: srgb('#ffffff') } },
                },
                {
                  index: 1,
                  fill: srgb('#336699'),
                  labels: { text: { color: srgb('#ffffff') } },
                },
                {
                  index: 2,
                  fill: srgb('#336699'),
                  labels: { text: { color: srgb('#ffffff') } },
                },
              ],
            },
          ],
        },
      ],
    },
  });
});
