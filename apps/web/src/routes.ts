/**
 * Screens have an address; dialogs, menus and sheets don't (design language §3.4). The address
 * is the hash, so a reload, the browser's back and a shared link land in the same place.
 */
export const settingsSections = {
  appearance: { label: "Appearance", hint: "Theme, text size, fonts" },
  providers: { label: "Providers & models", hint: "Sign-ins and the default model" },
  secrets: { label: "Secrets", hint: "Keys, tokens and passwords" },
  extensions: { label: "Extensions & MCP", hint: "What agents can use, set up once" },
  notifications: { label: "Notifications", hint: "On this device, when a session needs you" },
  background: { label: "Background", hint: "Pause all, sessions at once" },
  remote: { label: "Remote access", hint: "Your phone and other devices" },
  about: { label: "About", hint: "Version and updates" },
} as const;
export type SettingsSection = keyof typeof settingsSections;

/** What a session's side panel shows: its Details, or one of the views opened from them. */
const detailsViews = ["details", "routines", "agent", "tasks", "file"] as const;
export type DetailsView = (typeof detailsViews)[number];

export type Route =
  | { name: "home" }
  | { name: "new" }
  /** Apps: every app as an icon, and the conversations apps are being built in. */
  | { name: "apps" }
  /**
   * `panel`: a session's Details as their own screen (compact); wider, the side panel opens on it.
   * `view`: a view an extension offers of the session, by its key: beside the conversation, or a
   * screen of its own on compact.
   */
  | { name: "session"; id: string; panel?: DetailsView; view?: string }
  /**
   * An app (an agent with a home view), as itself: its own session's views are its pages. Without
   * `view`, its home page. `info`: App info, the page about the app, outside it.
   */
  | { name: "app"; id: string; view?: string; info?: true }
  | { name: "archived" }
  /** Without an id, the list of agents; with one, that agent's editor. */
  | { name: "agents"; id?: string }
  /** Without a section: the list of sections on compact, General elsewhere. */
  | { name: "settings"; section?: SettingsSection };

const isSection = (value: string | undefined): value is SettingsSection => !!value && Object.hasOwn(settingsSections, value);
/** Addresses from before a section was renamed still land on it. */
const renamed: Record<string, SettingsSection> = { general: "appearance" };

const isView = (value: string | undefined): value is DetailsView => detailsViews.includes(value as DetailsView);

export function parseRoute(hash: string): Route {
  const [first, second, third, fourth] = hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  switch (first) {
    case "new":
    case "apps":
    case "archived":
      return { name: first };
    // Background is a section of Settings now; its old address still lands there.
    case "background":
      return { name: "settings", section: "background" };
    case "agents":
      return second ? { name: "agents", id: second } : { name: "agents" };
    case "s":
      if (!second) return { name: "home" };
      if (third === "view" && fourth) return { name: "session", id: second, view: fourth };
      if (third !== "details") return { name: "session", id: second };
      return { name: "session", id: second, panel: isView(fourth) ? fourth : "details" };
    case "app":
      if (!second) return { name: "home" };
      if (third === "info") return { name: "app", id: second, info: true };
      return third === "view" && fourth ? { name: "app", id: second, view: fourth } : { name: "app", id: second };
    case "settings":
      if (second && Object.hasOwn(renamed, second)) return { name: "settings", section: renamed[second]! };
      return isSection(second) ? { name: "settings", section: second } : { name: "settings" };
    default:
      return { name: "home" };
  }
}

/** The address of a route, as a link's `href`. */
export function href(route: Route): string {
  switch (route.name) {
    case "home":
      return "#/";
    case "session": {
      const session = `#/s/${encodeURIComponent(route.id)}`;
      if (route.view) return `${session}/view/${encodeURIComponent(route.view)}`;
      if (!route.panel) return session;
      return route.panel === "details" ? `${session}/details` : `${session}/details/${route.panel}`;
    }
    case "app": {
      const app = `#/app/${encodeURIComponent(route.id)}`;
      if (route.info) return `${app}/info`;
      return route.view ? `${app}/view/${encodeURIComponent(route.view)}` : app;
    }
    case "settings":
      return route.section ? `#/settings/${route.section}` : "#/settings";
    case "agents":
      return route.id ? `#/agents/${encodeURIComponent(route.id)}` : "#/agents";
    default:
      return `#/${route.name}`;
  }
}

/** Goes to a screen, as following a link would. */
export function go(route: Route) {
  window.location.hash = href(route).slice(1);
}

/** The tab's title for a route; a session's own name, and an app's, are added by the shell. */
export function routeTitle(route: Route): string {
  switch (route.name) {
    case "home":
    case "new":
      return "New session";
    case "session":
      return "Session";
    case "apps":
      return "Apps";
    case "app":
      return route.info ? "App info" : "App";
    case "archived":
      return "Archived";
    case "agents":
      return "Agents";
    case "settings":
      return route.section ? settingsSections[route.section].label : "Settings";
  }
}
