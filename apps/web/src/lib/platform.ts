/** An iPhone or iPad, in any browser. An iPad says it is a Mac; only its touch screen tells. */
export const isIos = () =>
  /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
