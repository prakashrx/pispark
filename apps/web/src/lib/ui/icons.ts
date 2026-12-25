// SVG geometry from the supplied PiSpark designs; no external icon runtime.
export const icons = {
  /** Close a panel. */
  close: [{ tag: "path", attrs: { d: "M6 6l12 12M18 6L6 18", "stroke-linecap": "round", "stroke-width": "1.8" } }],
  /** A session's views, in a split beside the conversation. */
  panel: [
    { tag: "rect", attrs: { x: "3.5", y: "4.5", width: "17", height: "15", rx: "2", "stroke-width": "1.6" } },
    { tag: "path", attrs: { d: "M14.5 4.5v15", "stroke-width": "1.6" } },
  ],
  // Four tiles, one set apart: things added to PiSpark.
  extensions: [
    { tag: "rect", attrs: { x: "3.5", y: "3.5", width: "7", height: "7", rx: "1.5" } },
    { tag: "rect", attrs: { x: "3.5", y: "13.5", width: "7", height: "7", rx: "1.5" } },
    { tag: "rect", attrs: { x: "13.5", y: "13.5", width: "7", height: "7", rx: "1.5" } },
    { tag: "rect", attrs: { x: "14", y: "3", width: "6", height: "6", rx: "1.5", transform: "rotate(45 17 6)" } },
  ],
  /** Give a panel the whole screen, or show something in full. */
  expand: [
    {
      tag: "path",
      attrs: { d: "M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7", "stroke-linecap": "round", "stroke-linejoin": "round", "stroke-width": "1.7" },
    },
  ],
  stop: [{ tag: "rect", attrs: { x: "7", y: "7", width: "10", height: "10", rx: "2", fill: "currentColor", stroke: "none" } }],
  /** Waiting: its run ended, and something it is owed has not come yet. */
  pause: [{ tag: "path", attrs: { d: "M9 6v12M15 6v12", "stroke-linecap": "round", "stroke-width": "2" } }],
  menu: [
    {
      tag: "path",
      attrs: {
        d: "M4 7h16M4 12h16M4 17h16",
        "stroke-linecap": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  collapse: [
    {
      tag: "path",
      attrs: {
        d: "M11 19l-7-7 7-7m8 14l-7-7 7-7",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  chevronRight: [
    {
      tag: "path",
      attrs: {
        d: "M9 5l7 7-7 7",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "2",
      },
    },
  ],
  apps: [
    {
      tag: "path",
      attrs: { d: "M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z", "stroke-linejoin": "round", "stroke-width": "1.8" },
    },
  ],
  archive: [
    {
      tag: "path",
      attrs: {
        d: "M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  restore: [
    {
      tag: "path",
      attrs: {
        d: "M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  trash: [
    {
      tag: "path",
      attrs: {
        d: "M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  settings: [
    {
      tag: "path",
      attrs: {
        d: "M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
    {
      tag: "path",
      attrs: {
        d: "M15 12a3 3 0 11-6 0 3 3 0 016 0z",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  search: [
    {
      tag: "path",
      attrs: {
        d: "M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "2",
      },
    },
  ],
  folder: [
    {
      tag: "path",
      attrs: {
        d: "M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  lock: [
    {
      tag: "path",
      attrs: {
        d: "M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  chevronDown: [
    {
      tag: "path",
      attrs: {
        d: "M19 9l-7 7-7-7",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "2",
      },
    },
  ],
  person: [
    {
      tag: "path",
      attrs: {
        d: "M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  model: [
    {
      tag: "path",
      attrs: {
        d: "M3 6l9-4 9 4m-9-4v20m-9-8l9 4 9-4",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  arrowUp: [
    {
      tag: "path",
      attrs: {
        d: "M5 10l7-7m0 0l7 7m-7-7v18",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "2.2",
      },
    },
  ],
  thought: [
    {
      tag: "path",
      attrs: {
        d: "M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  paperclip: [
    {
      tag: "path",
      attrs: {
        d: "M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l8.57-8.57A4 4 0 1118 8.84l-8.59 8.57a2 2 0 01-2.83-2.83l8.49-8.48",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  file: [
    {
      tag: "path",
      attrs: {
        d: "M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  camera: [
    {
      tag: "path",
      attrs: { d: "M4 8h3l2-3h6l2 3h3v11H4z", "stroke-linecap": "round", "stroke-linejoin": "round", "stroke-width": "1.8" },
    },
    { tag: "circle", attrs: { cx: "12", cy: "13", r: "3.5", "stroke-width": "1.8" } },
  ],
  image: [
    { tag: "rect", attrs: { x: "4", y: "4", width: "16", height: "16", rx: "3", "stroke-width": "1.8" } },
    { tag: "circle", attrs: { cx: "9.5", cy: "9.5", r: "1.5", "stroke-width": "1.8" } },
    {
      tag: "path",
      attrs: { d: "M20 15l-4.5-4.5L6 20", "stroke-linecap": "round", "stroke-linejoin": "round", "stroke-width": "1.8" },
    },
  ],
  checkBold: [
    {
      tag: "path",
      attrs: {
        d: "M5 13l4 4L19 7",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "2.5",
      },
    },
  ],
  code: [
    {
      tag: "path",
      attrs: {
        d: "M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  check: [
    {
      tag: "path",
      attrs: {
        d: "M5 13l4 4L19 7",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  clipboard: [
    {
      tag: "path",
      attrs: {
        d: "M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  alert: [
    {
      tag: "circle",
      attrs: { cx: "12", cy: "12", r: "9", "stroke-width": "1.8" },
    },
    {
      tag: "path",
      attrs: {
        d: "M12 7.5v5.25M12 16.25v.25",
        "stroke-linecap": "round",
        "stroke-width": "2",
      },
    },
  ],
  info: [
    {
      tag: "circle",
      attrs: { cx: "12", cy: "12", r: "9", "stroke-width": "1.8" },
    },
    {
      tag: "path",
      attrs: {
        d: "M12 11v5.5M12 7.75v.25",
        "stroke-linecap": "round",
        "stroke-width": "2",
      },
    },
  ],
  compose: [
    {
      tag: "path",
      attrs: {
        d: "M11 5H7a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M10 14l.6-2.8L18.2 3.6a1.3 1.3 0 011.9 0l.3.3a1.3 1.3 0 010 1.9L12.8 13.4 10 14z",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  pencil: [
    {
      tag: "path",
      attrs: {
        d: "M15.2 5.2l3.6 3.6M4 20l1-4.6L15.9 4.5a1.4 1.4 0 012 0l1.6 1.6a1.4 1.4 0 010 2L8.6 19 4 20z",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  plus: [
    {
      tag: "path",
      attrs: {
        d: "M12 4v16m8-8H4",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "2",
      },
    },
  ],
  settingsSearch: [
    {
      tag: "circle",
      attrs: {
        cx: "11",
        cy: "11",
        r: "8",
        "stroke-width": "1.75",
      },
    },
    {
      tag: "path",
      attrs: {
        d: "M21 21l-4.35-4.35",
        "stroke-linecap": "round",
        "stroke-width": "1.75",
      },
    },
  ],
  settingsFolder: [
    {
      tag: "path",
      attrs: {
        d: "M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z",
        "stroke-width": "1.75",
      },
    },
  ],
  settingsChevron: [
    {
      tag: "path",
      attrs: {
        d: "M19 9l-7 7-7-7",
        "stroke-width": "2",
      },
    },
  ],
  settingsPerson: [
    {
      tag: "path",
      attrs: {
        d: "M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z",
        "stroke-width": "1.75",
      },
    },
  ],
  settingsModel: [
    {
      tag: "path",
      attrs: {
        d: "M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4",
        "stroke-width": "1.75",
      },
    },
  ],
  settingsArrowUp: [
    {
      tag: "path",
      attrs: {
        d: "M5 10l7-7m0 0l7 7m-7-7v18",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "2",
      },
    },
  ],
  back: [
    {
      tag: "path",
      attrs: {
        d: "M15 19l-7-7 7-7",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "2",
      },
    },
  ],
  /** A session started by another, or something leaving for another place. */
  sessionOut: [
    {
      tag: "path",
      attrs: {
        d: "M14 4h6v6M10 14L20 4M20 14v6H4V4h6",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  /** Something that came back from another session. */
  sessionBack: [
    {
      tag: "path",
      attrs: {
        d: "M10 19l-7-7m0 0l7-7m-7 7h18",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  /** A command running on the host: a process. */
  terminal: [
    {
      tag: "path",
      attrs: {
        d: "M4 6l5 5-5 5M11 18h9",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  /** Kept running while no one watches. */
  pin: [
    {
      tag: "path",
      attrs: {
        d: "M12 3v4m0 0a4 4 0 0 1 4 4v2l2 3H6l2-3v-2a4 4 0 0 1 4-4Zm0 13v5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.8",
      },
    },
  ],
  general: [
    {
      tag: "circle",
      attrs: {
        cx: "12",
        cy: "12",
        r: "3",
        "stroke-width": "1.75",
      },
    },
    {
      tag: "path",
      attrs: {
        d: "M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-2 2 2 2 0 01-2-2v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83 0 2 2 0 010-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 01-2-2 2 2 0 012-2h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 010-2.83 2 2 0 012.83 0l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 012-2 2 2 0 012 2v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 0 2 2 0 010 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 012 2 2 2 0 01-2 2h-.09a1.65 1.65 0 00-1.51 1z",
        "stroke-width": "1.75",
      },
    },
  ],
  providers: [
    {
      tag: "path",
      attrs: {
        d: "M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4",
        "stroke-width": "1.75",
      },
    },
  ],
  people: [
    {
      tag: "path",
      attrs: {
        d: "M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z",
        "stroke-width": "1.75",
      },
    },
  ],
  channels: [
    {
      tag: "path",
      attrs: {
        d: "M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z",
        "stroke-width": "1.75",
      },
    },
  ],
  shortcuts: [
    {
      tag: "path",
      attrs: {
        d: "M12 19l9 2-9-18-9 18 9-2zm0 0v-8",
        "stroke-width": "1.75",
      },
    },
  ],
  bell: [
    {
      tag: "path",
      attrs: { d: "M6 10a6 6 0 1 1 12 0c0 4 1.5 5.5 2 6H4c.5-.5 2-2 2-6Z", "stroke-width": "1.8" },
    },
    {
      tag: "path",
      attrs: { d: "M10 19a2 2 0 0 0 4 0", "stroke-width": "1.8" },
    },
  ],
  clock: [
    {
      tag: "circle",
      attrs: { cx: "12", cy: "12", r: "9", "stroke-width": "1.8" },
    },
    {
      tag: "path",
      attrs: { d: "M12 7.5V12l3 2", "stroke-width": "1.8" },
    },
  ],
  help: [
    {
      tag: "path",
      attrs: {
        d: "M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
        "stroke-width": "1.75",
      },
    },
  ],
  system: [
    {
      tag: "path",
      attrs: {
        d: "M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z",
        "stroke-width": "1.75",
      },
    },
  ],
  sun: [
    {
      tag: "path",
      attrs: {
        d: "M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z",
        "stroke-width": "1.75",
      },
    },
  ],
  moon: [
    {
      tag: "path",
      attrs: {
        d: "M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z",
        "stroke-width": "1.75",
      },
    },
  ],
  globe: [
    {
      tag: "path",
      attrs: {
        d: "M12 21a9 9 0 100-18m0 18a9 9 0 110-18m0 18c2.5 0 4-4 4-9s-1.5-9-4-9m0 18c-2.5 0-4-4-4-9s1.5-9 4-9M3.5 9h17M3.5 15h17",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.75",
      },
    },
  ],
  phone: [
    {
      tag: "path",
      attrs: {
        d: "M8 3h8a1 1 0 011 1v16a1 1 0 01-1 1H8a1 1 0 01-1-1V4a1 1 0 011-1zm3 15h2",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.75",
      },
    },
  ],
  laptop: [
    {
      tag: "path",
      attrs: {
        d: "M4 6a1 1 0 011-1h14a1 1 0 011 1v9H4V6zm-2 12h20",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.75",
      },
    },
  ],
  /** A model server of your own. */
  server: [
    {
      tag: "path",
      attrs: {
        d: "M4 5a1 1 0 011-1h14a1 1 0 011 1v5H4V5zm0 5h16v5H4v-5zm0 5h16v4a1 1 0 01-1 1H5a1 1 0 01-1-1v-4zM7.5 7h.01M7.5 12.5h.01M7.5 18h.01",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.75",
      },
    },
  ],
  power: [
    {
      tag: "path",
      attrs: {
        d: "M12 3v8m6.4-4.4a8 8 0 11-12.8 0",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.75",
      },
    },
  ],
  copy: [
    {
      tag: "path",
      attrs: {
        d: "M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z",
        "stroke-width": "1.75",
      },
    },
  ],
  /** A new session from this point of the conversation. */
  fork: [
    { tag: "circle", attrs: { cx: "6", cy: "5", r: "2", "stroke-width": "1.75" } },
    { tag: "circle", attrs: { cx: "18", cy: "5", r: "2", "stroke-width": "1.75" } },
    { tag: "circle", attrs: { cx: "12", cy: "19", r: "2", "stroke-width": "1.75" } },
    {
      tag: "path",
      attrs: {
        d: "M6 7v2a3 3 0 003 3h6a3 3 0 003-3V7M12 12v5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.75",
      },
    },
  ],
  agentSearch: [
    {
      tag: "circle",
      attrs: {
        cx: "11",
        cy: "11",
        r: "7",
        "stroke-width": "2",
      },
    },
    {
      tag: "path",
      attrs: {
        d: "M20 20l-4-4",
        "stroke-linecap": "round",
        "stroke-width": "2",
      },
    },
  ],
  sourcesSearch: [
    {
      tag: "circle",
      attrs: {
        cx: "11",
        cy: "11",
        r: "8",
        "stroke-width": "1.75",
      },
    },
    {
      tag: "path",
      attrs: {
        d: "M21 21l-4.35-4.35",
        "stroke-linecap": "round",
        "stroke-width": "1.75",
      },
    },
  ],
  key: [
    { tag: "circle", attrs: { cx: "7.5", cy: "12", r: "3.75", "stroke-width": "1.7" } },
    {
      tag: "path",
      attrs: { d: "M11.25 12h9.25M17 12v3M20 12v2.5", "stroke-linecap": "round", "stroke-linejoin": "round", "stroke-width": "1.7" },
    },
  ],
  eye: [
    {
      tag: "path",
      attrs: {
        d: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z",
        "stroke-linejoin": "round",
        "stroke-width": "1.7",
      },
    },
    { tag: "circle", attrs: { cx: "12", cy: "12", r: "2.75", "stroke-width": "1.7" } },
  ],
} as const;
export type IconName = keyof typeof icons;

/** What every icon's `<svg>` carries besides its class. */
export const iconFrame = { "aria-hidden": "true", fill: "none", stroke: "currentColor", viewBox: "0 0 24 24" } as const;

/** The same drawing as `Icon`, as an element, for controls that build their own DOM (the message box's chips). */
export function iconElement(name: IconName, className = ""): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", className);
  for (const [key, value] of Object.entries(iconFrame)) svg.setAttribute(key, value);
  for (const shape of icons[name]) {
    const node = document.createElementNS(ns, shape.tag);
    for (const [key, value] of Object.entries(shape.attrs)) node.setAttribute(key, value);
    svg.append(node);
  }
  return svg;
}
