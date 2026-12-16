use emotiona_contract::Payload;
use emotiona_export::{read_package, read_run_package};
use std::{env, fs::File, io};

fn main() -> io::Result<()> {
    let mut args = env::args().skip(1);
    let mut archive = args.next();
    let seeded = archive.as_deref() == Some("--run");
    if seeded {
        archive = args.next();
    }
    let round_id = args.next();
    let path = archive.filter(|_| args.next().is_none()).ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::InvalidInput,
            "usage: inspect <v1-package.tar> [round-id] or inspect --run <seeded-package.tar> [ordinal]",
        )
    })?;
    if seeded {
        let ordinal = round_id
            .map(|id| id.parse::<u32>())
            .transpose()
            .map_err(io::Error::other)?;
        let package = read_run_package(File::open(path)?, ordinal)?;
        println!("Run {} ({:?})", package.origin.run_id, package.kind);
        if !package.required_event_capabilities.is_empty() {
            println!("Archive version {}", package.version);
            println!(
                "Required event capabilities {}",
                serde_json::to_string(&package.required_event_capabilities)?
            );
        }
        println!(
            "{} rounds, {} events",
            package.pool.len(),
            package.event_count
        );
        println!(
            "Total probability {}/{}",
            package.total_mass.numerator(),
            package.total_mass.denominator()
        );
        println!(
            "Hit probability {}/{}",
            package.hit_rate.numerator(),
            package.hit_rate.denominator()
        );
        println!(
            "Mean gross return {}/{} times wager",
            package.rtp.numerator(),
            package.rtp.denominator()
        );
        if let Some(round) = package.round {
            println!("{}", serde_json::to_string_pretty(&round)?);
        }
        return Ok(());
    }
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
