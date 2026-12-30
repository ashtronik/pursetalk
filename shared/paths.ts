/** Every page of the app. The server answers these with the app itself, and anything else with a 404. */
export const PATHS = ["/", "/setup", "/setup/bills", "/home", "/talk", "/plan", "/bills", "/savings", "/activity", "/settings", "/privacy"] as const;
export type Path = (typeof PATHS)[number];
