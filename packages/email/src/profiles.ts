export type ProfileId = "gmail-web" | "gmail-mobile-non-google" | "outlook-classic" | "outlook-new" | "apple-mail" | "ios-mail" | "yahoo";
export type Profile = { id: ProfileId; label: string; engine: string; basis: string };
/** `basis` states where the rule knowledge comes from. None of these profiles is verified by rendering in the real client. */
export const PROFILES: Record<ProfileId, Profile> = {
  "gmail-web": { id: "gmail-web", label: "Gmail (web / Google accounts)", engine: "Gmail CSS sanitiser", basis: "Google's published 'CSS support in Gmail' documentation" },
  "gmail-mobile-non-google": { id: "gmail-mobile-non-google", label: "Gmail app (non-Google accounts)", engine: "Gmail app, inline styles only", basis: "Google's published documentation: <style> and @media are removed" },
  "outlook-classic": { id: "outlook-classic", label: "Outlook for Windows (classic, Word engine)", engine: "Microsoft Word", basis: "Widely published compatibility knowledge (e.g. caniemail-style tables); not verified here" },
  "outlook-new": { id: "outlook-new", label: "New Outlook / Outlook on the web", engine: "Browser-based", basis: "No project-specific rules; generic checks only" },
  "apple-mail": { id: "apple-mail", label: "Apple Mail (macOS)", engine: "WebKit", basis: "Generic checks only (broad standards support)" },
  "ios-mail": { id: "ios-mail", label: "Apple Mail (iOS)", engine: "WebKit", basis: "Generic checks only (broad standards support)" },
  yahoo: { id: "yahoo", label: "Yahoo Mail", engine: "Yahoo sanitiser", basis: "Generic checks only" },
};
export const ALL_PROFILES = Object.keys(PROFILES) as ProfileId[];
