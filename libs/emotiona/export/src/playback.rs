use crate::{PoolRound, invalid, require, wire::valid_id};
use emotiona_contract::{Amount, Event, Payload, Round, Snapshot};
use std::{collections::HashSet, io};

/// Verify the delivered timeline and follow references for display. This uses
/// the serialized stops, wins and awards, without running the Lines evaluator.
pub(crate) fn validate_round(
    round: &Round,
    pool: &PoolRound,
    snapshot: &Snapshot,
) -> io::Result<()> {
    let definition = &snapshot.definition;
    require(
        round.version == 1
            && round.id == pool.round_id
            && round.snapshot_id == snapshot.id
            && round.wager == Amount(1_000_000),
        "invalid round version, reference or wager",
    )?;
    let [
        Event {
            payload: Payload::RoundStarted {},
            ..
        },
        Event {
            payload: Payload::GridRevealed { stops, columns },
            ..
        },
        Event {
            payload: Payload::WinsEvaluated { wins },
            ..
        },
        credits @ ..,
        Event {
            payload: Payload::RoundCompleted {},
            ..
        },
    ] = round.events.as_slice()
    else {
        return Err(invalid("invalid round event order"));
    };

    require(
        stops
            .iter()
            .zip(columns.iter())
            .zip(&definition.strips)
            .all(|((&stop, column), strip)| {
                stop < strip.len()
                    && column
                        .iter()
                        .enumerate()
                        .all(|(row, symbol)| *symbol == strip[(stop + row) % strip.len()])
            }),
        "grid disagrees with recorded stop references",
    )?;
    require(
        wins.len() == credits.len() && wins.len() <= definition.lines.len(),
        "invalid credit count",
    )?;
    let mut line_ids = HashSet::new();
    for (win, credit) in wins.iter().zip(credits) {
        let line = definition
            .lines
            .iter()
            .find(|line| line.id == win.line_id)
            .ok_or_else(|| invalid("unknown winning line"))?;
        require(
            line_ids.insert(&win.line_id)
                && (1..=5).contains(&win.positions.len())
                && win
                    .positions
                    .iter()
                    .enumerate()
                    .all(|(index, &[reel, row])| {
                        reel == index
                            && row == line.rows[index]
                            && win.symbol_id == columns[reel][row]
                    })
                && definition.awards.iter().any(|award| {
                    award.symbol_id == win.symbol_id
                        && award.count == win.positions.len()
                        && award.amount == win.amount
                }),
            "invalid win reference",
        )?;
        require(
            matches!(&credit.payload, Payload::AwardApplied { line_id } if line_id == &win.line_id)
                && credit.delta == win.amount,
            "invalid award credit",
        )?;
    }

    let mut ids = HashSet::new();
    let mut total = 0_u64;
    for (sequence, event) in round.events.iter().enumerate() {
        total = total
            .checked_add(event.delta.0)
            .ok_or_else(|| invalid("award sum overflow"))?;
        require(
            event.sequence == sequence
                && valid_id(&event.id)
                && ids.insert(&event.id)
                && event.mode_path == [definition.mode_id.as_str()]
                && event.running_total == Amount(total)
                && (event.delta.0 == 0 || matches!(event.payload, Payload::AwardApplied { .. })),
            "invalid event ledger",
        )?;
    }
    require(
        total == pool.gross_return.0,
        "round return disagrees with pool",
    )
}
