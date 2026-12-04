/**
 * Whether this browser was a paired device the last time it asked. A device that was opens the app at
 * once and checks alongside, instead of waiting a round trip for the answer every time; one that turns
 * out not to be any more (it was removed) forgets it and starts again at the pairing screen.
 */
const KEY = "pispark:paired";

export function wasPaired(): boolean {
  try {
    return localStorage.getItem(KEY) === "yes";
  } catch {
    return false;
  }
}

export function rememberPaired(paired: boolean) {
  try {
    if (paired) localStorage.setItem(KEY, "yes");
    else localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable: the app just asks first each time */
  }
}
