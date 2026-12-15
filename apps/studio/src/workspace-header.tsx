import * as Dialog from "@radix-ui/react-dialog";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { KeyboardEvent, MouseEventHandler, ReactNode } from "react";
import type { Account } from "./auth/client";
import { Brand } from "./brand";
import { StudioHelp } from "./help/studio-help";
import {
  ReleaseChangelog,
  releaseVersion,
} from "./release-history/release-version";
import type { SessionGame } from "./session";
import { StudioNavigationContext } from "./studio-navigation";
import { Icon, TourIcon, WorkspaceActions } from "./views";

type FocusTarget = () => HTMLButtonElement | null;

interface HeaderProps {
  children: ReactNode;
  active: boolean;
  game: SessionGame | null;
  gameIdentity?: ReactNode;
  onHome: MouseEventHandler<HTMLButtonElement>;
  onReturn?: MouseEventHandler<HTMLButtonElement> | undefined;
  onNewGame?: ((trigger: FocusTarget) => void) | undefined;
  onTour: MouseEventHandler<HTMLButtonElement>;
  account?: Account | undefined;
  suspended: boolean;
  onAccount: () => void;
  onAccounts: () => void;
  onSignOut?: ((trigger: FocusTarget) => void) | undefined;
  onHelpOpenChange: (open: boolean) => void;
  onExplore?: (() => void) | undefined;
  onChangelogOpenChange: (open: boolean) => void;
}

function menuItems(menu: HTMLDivElement | null) {
  return Array.from(
    menu?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [],
  );
}

export function WorkspaceHeader({
  children,
  active,
  game,
  gameIdentity,
  onHome,
  onReturn,
  onNewGame,
  onTour,
  account,
  suspended,
  onAccount,
  onAccounts,
  onSignOut,
  onHelpOpenChange,
  onExplore,
  onChangelogOpenChange,
}: HeaderProps) {
  const header = useRef<HTMLElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const [runNavHost, setRunNavHost] = useState<HTMLDivElement | null>(null);
  const [stickyHeight, setStickyHeight] = useState(0);
  const [condensed, setCondensed] = useState(false);
  const scrollCondensed = useRef(false);
  const [compact, setCompact] = useState(false);
  const [docked, setDocked] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const newGame = useRef<HTMLButtonElement>(null);
  const version = useRef<HTMLButtonElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const menuArea = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const resizeFocus = useRef<"menu" | "new" | "version" | null>(null);
  const firstMenuFocus = useRef<"first" | "last">("first");
  const changelogTrigger = useRef<FocusTarget | null>(null);
  const menuId = useId();
  const hasVersion = Boolean(account && !suspended);
  const hasMenu = Boolean(account || onSignOut || (compact && onNewGame));

  useEffect(() => {
    if (active || !changelogOpen) return;
    setChangelogOpen(false);
    onChangelogOpenChange(false);
  }, [active, changelogOpen, onChangelogOpenChange]);

  useLayoutEffect(() => {
    if (!active) return;
    function readScroll() {
      const offset = window.scrollY;
      const next = scrollCondensed.current ? offset >= 4 : offset > 24;
      if (next === scrollCondensed.current) return;
      scrollCondensed.current = next;
      setCondensed(next);
    }
    readScroll();
    window.addEventListener("scroll", readScroll, { passive: true });
    window.addEventListener("pageshow", readScroll);
    return () => {
      window.removeEventListener("scroll", readScroll);
      window.removeEventListener("pageshow", readScroll);
    };
  }, [active]);

  useLayoutEffect(() => {
    const shell = header.current;
    const content = row.current;
    const actions = tools.current;
    if (!active || !shell || !content || !actions || !runNavHost) return;

    const measureLayout = () => {
      const brand = content.querySelector(".brand span");
      // Measure the expanded controls even when the condensed or docked layout
      // is active so scrolling never changes which row contains the run tabs.
      const desktopTools = Array.from(actions.children).reduce(
        (width, action) => {
          const { marginLeft, marginRight } = getComputedStyle(action);
          return (
            width +
            action.getBoundingClientRect().width +
            Number.parseFloat(marginLeft || "0") +
            Number.parseFloat(marginRight || "0")
          );
        },
        0,
      );
      const identityWidth =
        Number.parseFloat(getComputedStyle(content).fontSize) * 10;
      // Account for the expanded logo hit area, its wordmark gap and the
      // space on either side of the run navigation and identity.
      const topRowWidth =
        desktopTools +
        44 +
        (brand?.getBoundingClientRect().width ?? 0) +
        identityWidth +
        48;
      const available = content.clientWidth;
      const nextCompact =
        window.innerWidth <= 640 || (available > 0 && available < topRowWidth);
      const nextDocked = window.innerWidth <= 800 || nextCompact;
      // The portal child can wrap or scroll once docked. Read its preferred
      // width in place without replacing its DOM or disturbing keyboard focus.
      let runWidth = 0;
      if (!nextDocked && runNavHost.firstElementChild) {
        runNavHost.dataset.measuring = "true";
        runWidth = runNavHost.firstElementChild.getBoundingClientRect().width;
        delete runNavHost.dataset.measuring;
      }
      const shouldDock =
        nextDocked || (available > 0 && available < topRowWidth + runWidth);
      const focused = document.activeElement;
      if (
        nextCompact &&
        (focused === newGame.current || focused === version.current)
      ) {
        resizeFocus.current = "menu";
      }
      if (
        !nextCompact &&
        focused instanceof HTMLButtonElement &&
        menu.current?.contains(focused)
      ) {
        if (focused.name === "new" || focused.name === "version") {
          resizeFocus.current = focused.name;
          setMenuOpen(false);
        }
      }
      setCompact(nextCompact);
      setDocked(shouldDock);
    };

    const documentStyle = document.documentElement.style;
    let lastHeight = -1;
    const measureHeight = () => {
      const height = shell.getBoundingClientRect().height;
      if (height === lastHeight) return;
      lastHeight = height;
      documentStyle.setProperty("--studio-sticky-height", `${height}px`);
      setStickyHeight(height);
    };
    measureLayout();
    measureHeight();
    const widths = new Map<Element, number>();
    const resize =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver((entries) => {
            let widthChanged = false;
            for (const { target, contentRect } of entries) {
              if (widths.get(target) !== contentRect.width) widthChanged = true;
              widths.set(target, contentRect.width);
            }
            if (widthChanged) measureLayout();
            measureHeight();
          });
    resize?.observe(shell, { box: "border-box" });
    resize?.observe(content);
    resize?.observe(actions);
    resize?.observe(runNavHost);
    const mutation = new MutationObserver(measureLayout);
    mutation.observe(runNavHost, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    window.addEventListener("resize", measureLayout);
    return () => {
      resize?.disconnect();
      mutation.disconnect();
      window.removeEventListener("resize", measureLayout);
      documentStyle.removeProperty("--studio-sticky-height");
    };
  }, [active, runNavHost]);

  useLayoutEffect(() => {
    const target = resizeFocus.current;
    resizeFocus.current = null;
    if (target === "menu") menuTrigger.current?.focus({ preventScroll: true });
    if (target === "new") newGame.current?.focus({ preventScroll: true });
    if (target === "version") version.current?.focus({ preventScroll: true });
  }, [compact]);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    const items = menuItems(menu.current);
    if (firstMenuFocus.current === "last") items.at(-1)?.focus();
    else items[0]?.focus();
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    function onOutsidePress(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !menuArea.current?.contains(event.target)
      ) {
        setMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", onOutsidePress);
    return () => document.removeEventListener("pointerdown", onOutsidePress);
  }, [menuOpen]);

  function closeMenu(restoreFocus: boolean) {
    if (restoreFocus) menuTrigger.current?.focus({ preventScroll: true });
    setMenuOpen(false);
  }

  function handleMenuKeys(event: KeyboardEvent) {
    if (!menuOpen) return;
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      closeMenu(true);
      return;
    }
    const items = menuItems(menu.current);
    const current = items.findIndex((item) => item === document.activeElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    const adjacent = (current + step + items.length) % items.length;
    const indices: Record<string, number> = {
      ArrowDown: adjacent,
      ArrowUp: adjacent,
      Home: 0,
      End: items.length - 1,
    };
    const next = indices[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items[next]?.focus();
  }

  function openChangelog(trigger: FocusTarget) {
    changelogTrigger.current = trigger;
    changeChangelog(true);
  }

  function changeChangelog(open: boolean) {
    setChangelogOpen(open);
    onChangelogOpenChange(open);
  }

  const fromMenu = () => menuTrigger.current;
  function fromDesktop(button: HTMLButtonElement | null) {
    return header.current?.dataset.compact === "true" ? fromMenu() : button;
  }

  function menuAction(
    label: string,
    activate: () => void,
    name?: "new" | "version",
  ) {
    return (
      <button
        className="button button-quiet"
        type="button"
        role="menuitem"
        name={name}
        tabIndex={-1}
        onClick={() => {
          closeMenu(true);
          activate();
        }}
      >
        {label}
      </button>
    );
  }

  const navigation = useMemo(
    () => ({
      runNavHost: active ? runNavHost : null,
      stickyHeight: active ? stickyHeight : 0,
    }),
    [active, runNavHost, stickyHeight],
  );

  return (
    <StudioNavigationContext.Provider value={navigation}>
      {game && (
        <header
          ref={header}
          className="studio-header workspace-header"
          data-condensed={condensed}
          data-compact={compact}
          data-docked={docked}
          hidden={!active}
          inert={!active}
        >
          <div className="studio-container workspace-header-row" ref={row}>
            <Brand onClick={onHome} />
            <div className="studio-run-nav-host" ref={setRunNavHost} />
            {game && (
              <WorkspaceActions
                game={game}
                gameIdentity={gameIdentity}
                onReturn={onReturn}
              />
            )}
            <div className="workspace-header-tools" ref={tools}>
              {onNewGame && (
                <button
                  className="button button-primary workspace-header-wide new-game"
                  type="button"
                  ref={newGame}
                  onClick={() => onNewGame(() => fromDesktop(newGame.current))}
                >
                  <Icon>
                    <path d="M12 5v14M5 12h14" />
                  </Icon>
                  New game
                </button>
              )}
              {hasVersion &&
                (releaseVersion ? (
                  <button
                    className="button button-quiet workspace-header-wide release-version"
                    type="button"
                    aria-label={`${releaseVersion} changelog`}
                    ref={version}
                    onClick={() =>
                      openChangelog(() => fromDesktop(version.current))
                    }
                  >
                    {releaseVersion}
                  </button>
                ) : (
                  <span className="workspace-header-wide release-version">
                    Development
                  </span>
                ))}
              {hasVersion && (
                <StudioHelp
                  onOpenChange={onHelpOpenChange}
                  onExplore={onExplore}
                />
              )}
              <div className="workspace-tour-action">
                <button
                  className="button button-quiet tour-launch"
                  type="button"
                  aria-label="Guided tour"
                  onClick={onTour}
                >
                  <TourIcon />
                </button>
                <span aria-hidden="true">Guided tour</span>
              </div>
              {hasMenu && (
                <div
                  className="workspace-account-menu"
                  ref={menuArea}
                  onKeyDown={handleMenuKeys}
                  onBlur={(event) => {
                    if (
                      !event.relatedTarget ||
                      !event.currentTarget.contains(event.relatedTarget)
                    )
                      setMenuOpen(false);
                  }}
                >
                  <button
                    className="button button-quiet workspace-menu-trigger"
                    ref={menuTrigger}
                    type="button"
                    aria-label="Account menu"
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    aria-controls={menuOpen ? menuId : undefined}
                    onClick={() => {
                      firstMenuFocus.current = "first";
                      setMenuOpen(!menuOpen);
                    }}
                    onKeyDown={(event) => {
                      if (
                        menuOpen ||
                        (event.key !== "ArrowDown" && event.key !== "ArrowUp")
                      )
                        return;
                      event.preventDefault();
                      firstMenuFocus.current =
                        event.key === "ArrowUp" ? "last" : "first";
                      setMenuOpen(true);
                    }}
                  >
                    <Icon>
                      <path d="M4 6h16M4 12h16M4 18h16" />
                    </Icon>
                  </button>
                  {menuOpen && (
                    <div
                      className="workspace-menu-panel"
                      role="menu"
                      aria-label="Account menu"
                      ref={menu}
                      id={menuId}
                    >
                      {compact &&
                        onNewGame &&
                        menuAction(
                          "New game",
                          () => onNewGame(fromMenu),
                          "new",
                        )}
                      {compact &&
                        hasVersion &&
                        (releaseVersion ? (
                          menuAction(
                            `${releaseVersion} changelog`,
                            () => openChangelog(fromMenu),
                            "version",
                          )
                        ) : (
                          <span className="release-version" role="presentation">
                            Development
                          </span>
                        ))}
                      {account && menuAction("Your account", onAccount)}
                      {account?.role === "root" &&
                        menuAction("Accounts", onAccounts)}
                      {onSignOut &&
                        menuAction("Sign out", () => onSignOut(fromMenu))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>
      )}
      <div
        className="workspace-header-slot"
        aria-hidden="true"
        hidden={!active}
      />
      {active && hasVersion && (
        <Dialog.Root open={changelogOpen} onOpenChange={changeChangelog}>
          <ReleaseChangelog
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              changelogTrigger.current?.()?.focus({ preventScroll: true });
              changelogTrigger.current = null;
            }}
          />
        </Dialog.Root>
      )}
      {children}
    </StudioNavigationContext.Provider>
  );
}
