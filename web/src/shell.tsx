import { Component, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Path } from "../../shared/paths.ts";
import { Buddy, Icon, type IconName } from "./art.tsx";
import { go, Link, usePath } from "./nav.tsx";
import { Activity, Bills, Front, Home, Missing, Plan, Privacy, Savings, Settings, SetupBills, SetupMoney } from "./pages.tsx";
import { Blank, Btn, cls, LinkBtn, SignIn } from "./parts.tsx";
import { Pops } from "./pops.tsx";
import { serverNow, useApp, wasHere } from "./purse.tsx";
import { Talk } from "./talk.tsx";

/** The frame around every page: menu, header, notices, the open pop-up and the short message at the bottom. */

const MENU: [Path, string, IconName][] = [["/home", "Home", "home"], ["/talk", "Talk", "talk"], ["/plan", "Plan", "plan"], ["/bills", "Bills", "bill"], ["/savings", "Savings", "save"], ["/activity", "Activity", "list"]];
const PAGES: Record<Path, { name: string; title: string; view: () => ReactNode; open?: boolean }> = {
  "/": { name: "front", title: "PurseTalk: talk it over before you spend it", view: Front, open: true },
  "/privacy": { name: "privacy", title: "Privacy and terms", view: Privacy, open: true },
  "/setup": { name: "setup", title: "Set up your purse", view: SetupMoney },
  "/setup/bills": { name: "setup2", title: "Your main bills", view: SetupBills },
  "/home": { name: "home", title: "Home", view: Home },
  "/talk": { name: "talk", title: "Talk", view: Talk },
  "/plan": { name: "plan", title: "Plan", view: Plan },
  "/bills": { name: "bills", title: "Bills", view: Bills },
  "/savings": { name: "savings", title: "Savings", view: Savings },
  "/activity": { name: "activity", title: "Activity", view: Activity },
  "/settings": { name: "prefs", title: "Settings", view: Settings },
};
const LOST = { name: "missing", title: "Page not found", view: Missing, open: true };

const Logo = ({ to }: { to: Path }) => <Link to={to} className="logo" aria-label="PurseTalk home"><Buddy /><span>PurseTalk</span></Link>;
const Tabs = ({ path }: { path: Path | null }) => MENU.map(([to, name, icon]) => <Link key={to} to={to} aria-current={to === path ? "page" : undefined}><Icon name={icon} /><span>{name}</span></Link>);
const Gear = ({ path }: { path: Path | null }) => <Link to="/settings" className="gear" aria-label="Settings" aria-current={path === "/settings" ? "page" : undefined}><Icon name="gear" /><span>Settings</span></Link>;

const Loading = () => <div className="load" aria-busy="true"><p role="status">Opening your purse…</p><i /><i /><i /></div>;
function Down() {
  const { reload } = useApp();
  return <Blank art={<Buddy mood="worried" />} title="Your purse didn’t load"><p>Nothing is lost. The page couldn’t reach the server.</p><Btn look="pri" onClick={reload}>Try again</Btn></Blank>;
}

/** A fault in one page leaves the menu standing, with a way to go on. */
class Net extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  override render() {
    if (!this.state.broken) return this.props.children;
    return <Blank art={<Buddy mood="worried" />} title="This page stopped working"><p>Your purse is safe. Loading the page again usually helps.</p><Btn look="pri" onClick={() => location.reload()}>Load it again</Btn></Blank>;
  }
}

export function Shell() {
  const app = useApp(), { who, s, pop, note, setCheer, gone, close, offline, talk, toast } = app, path = usePath(), page = path ? PAGES[path] : LOST, setup = path === "/setup" || path === "/setup/bills";
  const main = useRef<HTMLElement>(null), first = useRef(true), [told, setTold] = useState(0);

  // Who may see what. A purse goes past the front page and the setup; without one, the inside pages lead back.
  const to: Path | null =
    who.is === "here" ? (path === "/" || setup ? "/home" : null)
    : who.is === "new" ? (path !== null && !setup && path !== "/privacy" ? "/setup" : null)
    : who.is === "nobody" ? (page.open || setup ? null : "/")
    : null;
  useEffect(() => { if (to) go(to, { replace: true }); }, [to]);
  useEffect(() => { if (who.is === "nobody" && to === "/") note("Try the demo or sign in to open a purse."); }, [who.is, to, note]);

  // WorkOS sends people back here when a sign-in didn't work.
  useEffect(() => {
    const why = new URLSearchParams(location.search).get("signin");
    if (!why) return;
    history.replaceState(null, "", location.pathname);
    note(why === "down" ? "Sign-in isn’t answering right now. Please try again soon." : "That sign-in didn’t finish. Please try again.");
  }, [note]);

  // Every new page starts at its top, tells screen readers its name, and forgets what belonged to the last one.
  // Before the page's own effects, so that a page may open a pop-up as it appears. Talk looks after its own scrolling.
  useLayoutEffect(() => {
    document.title = path === "/" ? page.title : `${page.title} · PurseTalk`;
    if (first.current) { first.current = false; return; }
    close();
    setCheer(false);
    gone.clear();
    if (path !== "/talk") main.current?.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [path]); // only a new address counts here

  // When a wait ends, say so once, wherever the person is, except on Home, which shows it in its own strip.
  const ends = s?.waiting?.endsAt ?? 0;
  useEffect(() => {
    if (!ends || told === ends || path === "/home" || page.open) return;
    const late = ends - serverNow();
    if (late < -3000) return; // it was over before this page was opened: the card says so
    const timer = setTimeout(() => { setTold(ends); if (!pop) app.open({ kind: "done" }); }, Math.min(Math.max(0, late) + 300, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [ends, told, path, page.open, pop, app]);

  const inside = !page.open && !setup, ready = page.open || (setup && who.is !== "asking" && who.is !== "down") || s;
  const waiting = to !== null || (path === "/" && who.is === "asking" && wasHere());
  const View = page.view;
  return (
    <div className="app">
      <div className={cls("shell", `pg-${page.name}`, page.open && "out")}>
        <div className="behind" inert={pop !== null}>
          {inside && <div className="side"><Logo to="/home" /><nav aria-label="Main"><Tabs path={path} /></nav><Gear path={path} /></div>}
          <div className="mainc">
            <header className="hd"><Logo to={s ? "/home" : "/"} />{page.open ? <div className="row">{path === "/" ? <SignIn look="txt">Sign in</SignIn> : <LinkBtn look="txt" to={s ? "/home" : "/"}>Home</LinkBtn>}</div> : inside && <Gear path={path} />}</header>
            {offline ? <p className="ban" role="status"><Icon name="warn" /><span>You’re offline. You can look around, and new entries wait until you’re back.</span></p>
              : talk === "busy" && inside && <p className="ban" role="status"><Icon name="clock" /><span>The AI is busy. The form still works, and your numbers are up to date.</span></p>}
            <main className="main" id="main" tabIndex={-1} ref={main}>
              <div className="wrap"><Net key={path}>{waiting ? <Loading /> : ready ? <View /> : who.is === "down" ? <Down /> : <Loading />}</Net></div>
              {path !== "/talk" && <footer className="foot"><span>PurseTalk plans and advises. It never moves your money.</span><Link to="/privacy">Privacy and terms</Link></footer>}
            </main>
            {inside && <nav className="tabs btm" aria-label="Main, phone"><Tabs path={path} /></nav>}
          </div>
        </div>
        <Pops />
        <div className="toast" role="status">{toast && <span>{toast}</span>}</div>
      </div>
    </div>
  );
}
