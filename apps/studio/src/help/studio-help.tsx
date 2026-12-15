import * as Dialog from "@radix-ui/react-dialog";
import { useRef } from "react";
import type { ReactNode } from "react";
import "./studio-help.css";

function HelpIcon({
  children,
  size = 18,
}: {
  children: ReactNode;
  size?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      stroke="currentColor"
      fill="none"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

export function StudioHelp({
  onOpenChange,
  onExplore,
}: {
  onOpenChange: (open: boolean) => void;
  onExplore?: (() => void) | undefined;
}) {
  const exploreAfterClose = useRef<(() => void) | null>(null);
  return (
    <Dialog.Root onOpenChange={onOpenChange}>
      <Dialog.Trigger asChild>
        <button
          className="button button-quiet studio-help-trigger"
          type="button"
          aria-label="Help"
          title="Help"
        >
          <HelpIcon size={20}>
            <circle cx="12" cy="12" r="9.5" />
            <path d="M9.1 9a2.9 2.9 0 1 1 4.5 2.45c-1 .66-1.6 1.03-1.6 2.12M12 17h.01" />
          </HelpIcon>
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content
          className="dialog-card studio-help-dialog"
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            if (!exploreAfterClose.current) return;
            event.preventDefault();
            const explore = exploreAfterClose.current;
            exploreAfterClose.current = null;
            explore();
          }}
        >
          <div className="studio-help-heading">
            <Dialog.Title className="dialog-title">
              How Emotiona builds slot math
            </Dialog.Title>
            <Dialog.Close asChild>
              <button className="button button-quiet" type="button">
                Close
              </button>
            </Dialog.Close>
          </div>
          <article
            className="studio-help-guide"
            tabIndex={0}
            aria-label="Emotiona help"
          >
            {onExplore && (
              <div className="studio-help-example">
                <Dialog.Close
                  className="button button-secondary"
                  onClick={() => {
                    exploreAfterClose.current = onExplore;
                  }}
                >
                  Explore Solar Ridge{" "}
                  <span className="example-badge">Example</span>
                </Dialog.Close>
                <p>
                  Try changes in a temporary example, then return to your game.
                </p>
              </div>
            )}
            <p>
              Slot math describes how often a spin pays and how much it pays. In
              a <strong>fixed-payout</strong> run, Emotiona builds a pool of
              possible spin results from a list of payout amounts.
            </p>
            <p>
              For a <strong>Symbols</strong> run, choose Symbols in Targets,
              then Configure symbols. In Lines, matching symbols pay along a
              path. Any Pays counts each symbol across the whole grid. Changing
              weights or awards changes the payout odds.
            </p>
            <section>
              <h3>Reel strips</h3>
              <p>
                In a personal game, choose Reel strips in Targets to start with
                five reels and three visible rows. Use the Move controls or drag
                a stop to change the symbols that appear together. Each reel
                wraps from its last stop to its first.
              </p>
              <p>
                Pin a forecast before editing and compare the payout
                distribution. Reconcile any changed payout keys, then apply the
                draft and generate. Playback shows the original draws and
                strips. Buckets lets you inspect seeds and swap equal-return
                seeds in the retained pool.
              </p>
              <p>
                Optimize strip order searches for a same-count rearrangement
                using the source run’s quotas. Generate the variant to measure
                its results and use Compare to check it against its source.
              </p>
            </section>
            <section>
              <h3>
                <HelpIcon>
                  <circle cx="12" cy="12" r="9.5" />
                  <circle cx="12" cy="12" r="5.5" />
                  <circle cx="12" cy="12" r="1.5" />
                </HelpIcon>
                What the targets mean
              </h3>
              <p>
                <strong>Return to player (RTP)</strong> is the share of credits
                played that comes back as payouts. At 96% RTP, that’s 96 credits
                back per 100 played, on average.
              </p>
              <p>
                <strong>Hit rate</strong> is how often a spin pays anything,
                even less than you put in.
              </p>
              <p>
                <strong>Volatility</strong> describes how much payouts vary.
              </p>
              <p>Emotiona can turn these targets into quotas for the pool.</p>
            </section>
            <section>
              <h3>
                <HelpIcon>
                  <path d="m12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5" />
                </HelpIcon>
                How the pool fills
              </h3>
              <p>
                Each draw produces one possible spin result. It starts with a{" "}
                <strong>seed</strong>, a number that lets Emotiona recreate the
                same result with the same settings.
              </p>
              <p>
                The <strong>odds</strong> tell us how likely each payout is. A{" "}
                <strong>quota</strong> sets how many results to keep for that
                payout.
              </p>
              <p>
                For example, if the pool needs two 3× payouts, Emotiona keeps
                the first two. If only one turns up, even an extra 7× payout
                can’t fill that spot.
              </p>
              <p>
                <strong>Candidate RTP</strong> counts every draw.{" "}
                <strong>Retained RTP</strong> counts only the results Emotiona
                kept. A third 3× payout would count toward candidate RTP, but it
                wouldn’t change retained RTP.
              </p>
            </section>
            <section>
              <h3>
                <HelpIcon>
                  <path
                    transform="rotate(45 12 12)"
                    d="M6 2c0 11 12 9 12 20M18 2c0 11-12 9-12 20M6.4 4h11.2M7.8 8h8.4M7.8 16h8.4M6.4 20h11.2"
                  />
                </HelpIcon>
                How the genetic algorithm works
              </h3>
              <p>
                In a fixed-payout run, one rare payout can hold up the whole
                pool. Emotiona’s <strong>genetic algorithm</strong> looks for
                odds that could fill the same quotas in fewer draws.
              </p>
              <p>
                It’s called genetic because new sets of odds inherit traits from
                their parents. One might start with the 3× odds from one parent
                and the 7× odds from another.
              </p>
              <ol role="list">
                <li>
                  <span>
                    Emotiona estimates how many draws each set of odds needs to
                    fill every quota. Fewer estimated draws earn a higher{" "}
                    <strong>supply efficiency</strong> score.
                  </span>
                </li>
                <li>
                  <span>
                    The best set stays. Emotiona mixes odds from the top scorers
                    and makes a few random changes. Later rounds make finer
                    tweaks.
                  </span>
                </li>
                <li>
                  <span>
                    Emotiona scores the new sets and repeats the process for 32
                    rounds, called <strong>generations</strong>.
                  </span>
                </li>
              </ol>
            </section>
            <section>
              <h3>
                <HelpIcon>
                  <path d="M8 3h8M10 3v6L3.7 19a1.35 1.35 0 0 0 1.2 2h14.2a1.35 1.35 0 0 0 1.2-2L14 9V3M7.2 14h9.6" />
                </HelpIcon>
                Why the test run matters
              </h3>
              <p>
                Even with better odds, that second 3× payout might arrive too
                late. A separate run tries the new odds with the same number of
                draws and shows whether the pool actually filled.
              </p>
              <p>
                In a Symbols experiment, search changes symbol weights while
                keeping the same quotas. Generate a separate variant and use
                Compare to see which payouts still fall short.
              </p>
            </section>
          </article>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
