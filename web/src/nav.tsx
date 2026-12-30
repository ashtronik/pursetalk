import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { PATHS, type Path } from "../../shared/paths.ts";

/** Real addresses for every page, without loading the app again. */

const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());
addEventListener("popstate", tell);

export function go(to: Path, { replace = false } = {}): void {
  if (to !== location.pathname || location.search) history[replace ? "replaceState" : "pushState"](null, "", to);
  tell();
}
const clean = () => location.pathname.replace(/(.)\/$/, "$1");
/** The page on screen, or null for an address that isn't ours. */
export function usePath(): Path | null {
  const path = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, clean);
  return (PATHS as readonly string[]).includes(path) ? (path as Path) : null;
}

/** A link inside the app. Ctrl, Cmd, Shift and the middle button still open a new tab. */
export function Link({ to, onClick, ...rest }: { to: Path } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    go(to);
  };
  return <a href={to} onClick={click} {...rest} />;
}
