// Icon shapes from Lucide (https://lucide.dev), ISC License, Copyright (c)
// Lucide Icons and Contributors. Only the icons the dashboard uses are copied
// here. Circles and rectangles are written as paths so that every shape can be
// animated the same way.
//
// `motion` is played once when the pointer enters the nearest `.icon-host`:
//   draw: the listed strokes are drawn again   turn: the icon turns back a bit
//   lift: the icon moves up and returns
const circle = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

interface IconShape {
  paths: string[];
  motion?: 'turn' | 'lift' | { draw: number[] };
}

const shapes = {
  activity: {
    paths: [
      'M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2',
    ],
  },
  house: {
    paths: [
      'M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8',
      'M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    ],
    motion: { draw: [0] },
  },
  'list-checks': {
    paths: ['M13 5h8', 'M13 12h8', 'M13 19h8', 'm3 17 2 2 4-4', 'm3 7 2 2 4-4'],
    motion: { draw: [3, 4] },
  },
  history: {
    paths: ['M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8', 'M3 3v5h5', 'M12 7v5l4 2'],
    motion: 'turn',
  },
  gauge: {
    paths: ['m12 14 4-4', 'M3.34 19a10 10 0 1 1 17.32 0'],
    motion: { draw: [0] },
  },
  folder: {
    paths: [
      'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z',
    ],
    motion: 'lift',
  },
  users: {
    paths: [
      'M14 22v-1a3 3 0 0 0-3-3H5a3 3 0 0 0-3 3v1',
      'M22 16v-1a3 3 0 0 0-3-3h-4',
      circle(16, 5, 3),
      circle(8, 11, 3),
    ],
    motion: 'lift',
  },
  user: {
    paths: ['M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2', circle(12, 7, 4)],
    motion: 'lift',
  },
  search: { paths: ['m21 21-4.34-4.34', circle(11, 11, 8)] },
  'circle-x': { paths: [circle(12, 12, 10), 'm15 9-6 6', 'm9 9 6 6'] },
  'circle-alert': { paths: [circle(12, 12, 10), 'M12 8v4', 'M12 16h.01'] },
  shuffle: {
    paths: [
      'm18 14 4 4-4 4',
      'm18 2 4 4-4 4',
      'M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22',
      'M2 6h1.972a4 4 0 0 1 3.6 2.2',
      'M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45',
    ],
  },
  'circle-dashed': {
    paths: [
      'M10.1 2.182a10 10 0 0 1 3.8 0',
      'M13.9 21.818a10 10 0 0 1-3.8 0',
      'M17.609 3.721a10 10 0 0 1 2.69 2.7',
      'M2.182 13.9a10 10 0 0 1 0-3.8',
      'M20.279 17.609a10 10 0 0 1-2.7 2.69',
      'M21.818 10.1a10 10 0 0 1 0 3.8',
      'M3.721 6.391a10 10 0 0 1 2.7-2.69',
      'M6.391 20.279a10 10 0 0 1-2.69-2.7',
    ],
  },
  'rotate-cw': { paths: ['M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8', 'M21 3v5h-5'] },
  minus: { paths: ['M5 12h14'] },
  'chevron-left': { paths: ['m15 18-6-6 6-6'] },
  'chevron-down': { paths: ['m6 9 6 6 6-6'] },
  check: { paths: ['M4 12l5 5L20 6'] },
  x: { paths: ['M18 6 6 18', 'm6 6 12 12'] },
  'bell-off': {
    paths: [
      'M10.268 21a2 2 0 0 0 3.464 0',
      'M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742',
      'm2 2 20 20',
      'M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05',
    ],
  },
  timer: { paths: ['M10 2h4', 'm12 14 3-3', circle(12, 14, 8)] },
  'git-branch': { paths: ['M15 6a9 9 0 0 0-9 9V3', circle(18, 6, 3), circle(6, 18, 3)] },
  copy: {
    paths: [
      'M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z',
      'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2',
    ],
  },
  menu: { paths: ['M4 5h16', 'M4 12h16', 'M4 19h16'] },
  'chevrons-up-down': { paths: ['m7 15 5 5 5-5', 'm7 9 5-5 5 5'] },
  'chevron-right': { paths: ['m9 18 6-6-6-6'] },
  plus: { paths: ['M5 12h14', 'M12 5v14'] },
  'key-round': {
    paths: [
      'M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z',
      circle(16.5, 7.5, 0.5),
    ],
  },
  'trash-2': {
    paths: [
      'M10 11v6',
      'M14 11v6',
      'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6',
      'M3 6h18',
      'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
    ],
  },
  'shield-check': {
    paths: [
      'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z',
      'm9 12 2 2 4-4',
    ],
  },
  pencil: {
    paths: [
      'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z',
      'm15 5 4 4',
    ],
  },
  ellipsis: { paths: [circle(12, 12, 1), circle(19, 12, 1), circle(5, 12, 1)] },
  'grip-vertical': {
    paths: [
      circle(9, 12, 1),
      circle(9, 5, 1),
      circle(9, 19, 1),
      circle(15, 12, 1),
      circle(15, 5, 1),
      circle(15, 19, 1),
    ],
  },
  'corner-down-right': { paths: ['m15 10 5 5-5 5', 'M4 4v7a4 4 0 0 0 4 4h12'] },
  'arrow-up': { paths: ['m5 12 7-7 7 7', 'M12 19V5'] },
  'arrow-down': { paths: ['M12 5v14', 'm19 12-7 7-7-7'] },
  'search-x': { paths: ['m13.5 8.5-5 5', 'm8.5 8.5 5 5', circle(11, 11, 8), 'm21 21-4.3-4.3'] },
  lock: {
    paths: [
      'M5 10h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z',
      'M7 10V7a5 5 0 0 1 10 0v3',
    ],
  },
} satisfies Record<string, IconShape>;

export type IconName = keyof typeof shapes;
export const icons: Record<IconName, IconShape> = shapes;
