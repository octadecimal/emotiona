use emotiona_contract::Payload;
use emotiona_export::read_package;
use std::{env, fs::File, io};

fn main() -> io::Result<()> {
    let mut args = env::args().skip(1);
    let archive = args.next();
    let round_id = args.next();
    let path = archive.filter(|_| args.next().is_none()).ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::InvalidInput,
            "usage: inspect <package.tar> [round-id]",
        )
    })?;
    let package = read_package(File::open(path)?, round_id.as_deref())?;
    println!("Run {}", package.provenance.run_id);
    println!(
        "{} rounds, {} events",
        package.pool.len(),
        package.event_count
    );
    println!(
        "Hit probability {}/{}",
        package.hit_weight, package.total_weight
    );
    println!(
        "Mean gross return {}/{} millionths of wager",
        package.weighted_return, package.total_weight
    );

    if let Some(round) = package.round {
        println!("Round {}", round.id);
        for event in round.events {
            match event.payload {
                Payload::GridRevealed { columns, .. } => {
                    for row in 0..3 {
                        println!(
                            "{}",
                            columns
                                .iter()
                                .map(|column| column[row].as_str())
                                .collect::<Vec<_>>()
                                .join(" ")
                        );
                    }
                }
                Payload::AwardApplied { line_id } => {
                    println!(
                        "Credit {line_id}: +{} (total {})",
                        event.delta.0, event.running_total.0
                    );
                }
                Payload::RoundCompleted {} => println!("Gross return {}", event.running_total.0),
                _ => {}
            }
        }
    }
    Ok(())
}
