use emotiona_contract::Payload;
use emotiona_export::{
    ParSheet, ParSheetOptions, read_package, read_run_package, write_csv, write_html,
    write_markdown,
};
use std::{
    env,
    fs::File,
    io::{self, Write},
};

const USAGE: &str = "usage: inspect <v1-package.tar> [round-id] \
    or inspect --run <seeded-package.tar> [ordinal] \
    or inspect --run <seeded-package.tar> --par-sheet [markdown|csv|html|json] [--include-reel-strips] [--include-payout-ledger]";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ParSheetFormat {
    Markdown,
    Csv,
    Html,
    Json,
}

impl ParSheetFormat {
    fn parse(value: &str) -> Option<Self> {
        match value {
            "markdown" => Some(Self::Markdown),
            "csv" => Some(Self::Csv),
            "html" => Some(Self::Html),
            "json" => Some(Self::Json),
            _ => None,
        }
    }
}

enum Command {
    Legacy {
        path: String,
        round_id: Option<String>,
    },
    RunSummary {
        path: String,
        ordinal: Option<u32>,
    },
    RunParSheet {
        path: String,
        format: ParSheetFormat,
        options: ParSheetOptions,
    },
}

fn usage_error(detail: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, format!("{detail}\n{USAGE}"))
}

fn parse_args(args: impl IntoIterator<Item = String>) -> io::Result<Command> {
    let mut iter = args.into_iter().peekable();
    let Some(first) = iter.next() else {
        return Err(usage_error("missing archive path"));
    };

    if first != "--run" {
        if first.starts_with("--") {
            return Err(usage_error(&format!("unexpected flag '{first}'")));
        }
        let round_id = iter.next();
        if let Some(ref arg) = round_id
            && arg.starts_with("--")
        {
            return Err(usage_error(
                "--par-sheet and related flags require --run <seeded-package.tar>",
            ));
        }
        if let Some(extra) = iter.next() {
            return Err(usage_error(&format!("unexpected argument '{extra}'")));
        }
        return Ok(Command::Legacy {
            path: first,
            round_id,
        });
    }

    let Some(path) = iter.next() else {
        return Err(usage_error("missing archive path after --run"));
    };
    if path.starts_with("--") {
        return Err(usage_error(&format!(
            "expected archive path after --run, found '{path}'"
        )));
    }

    let mut ordinal: Option<String> = None;
    let mut par_sheet: Option<ParSheetFormat> = None;
    let mut options = ParSheetOptions::default();

    while let Some(arg) = iter.next() {
        if arg == "--par-sheet" {
            if par_sheet.is_some() {
                return Err(usage_error("duplicate --par-sheet flag"));
            }
            let format = match iter.peek() {
                Some(next) if !next.starts_with("--") => {
                    let raw = iter.next().expect("peeked arg exists");
                    ParSheetFormat::parse(&raw).ok_or_else(|| {
                        usage_error(&format!(
                            "unsupported --par-sheet format '{raw}' (expected markdown, csv, html, or json)"
                        ))
                    })?
                }
                _ => ParSheetFormat::Markdown,
            };
            par_sheet = Some(format);
        } else if let Some(raw) = arg.strip_prefix("--par-sheet=") {
            if par_sheet.is_some() {
                return Err(usage_error("duplicate --par-sheet flag"));
            }
            let format = ParSheetFormat::parse(raw).ok_or_else(|| {
                usage_error(&format!(
                    "unsupported --par-sheet format '{raw}' (expected markdown, csv, html, or json)"
                ))
            })?;
            par_sheet = Some(format);
        } else if arg == "--include-reel-strips" {
            options.include_reel_strips = true;
        } else if arg == "--include-payout-ledger" {
            options.include_payout_ledger = true;
        } else if arg.starts_with("--") {
            return Err(usage_error(&format!("unknown flag '{arg}'")));
        } else if ordinal.is_none() && par_sheet.is_none() {
            ordinal = Some(arg);
        } else {
            return Err(usage_error(&format!("unexpected argument '{arg}'")));
        }
    }

    if let Some(format) = par_sheet {
        if ordinal.is_some() {
            return Err(usage_error("cannot combine [ordinal] with --par-sheet"));
        }
        return Ok(Command::RunParSheet {
            path,
            format,
            options,
        });
    }

    if options.include_reel_strips || options.include_payout_ledger {
        return Err(usage_error(
            "--include-reel-strips and --include-payout-ledger require --par-sheet",
        ));
    }

    let ordinal = ordinal
        .map(|id| id.parse::<u32>())
        .transpose()
        .map_err(io::Error::other)?;
    Ok(Command::RunSummary { path, ordinal })
}

fn main() -> io::Result<()> {
    match parse_args(env::args().skip(1))? {
        Command::RunParSheet {
            path,
            format,
            options,
        } => {
            let package = read_run_package(File::open(path)?, None)?;
            let sheet = ParSheet::from_run_package(&package, None, options)
                .map_err(|err| io::Error::new(io::ErrorKind::InvalidData, err.to_string()))?;
            let stdout = io::stdout();
            let mut out = stdout.lock();
            match format {
                ParSheetFormat::Markdown => write_markdown(&sheet, &mut out)?,
                ParSheetFormat::Csv => write_csv(&sheet, &mut out)?,
                ParSheetFormat::Html => write_html(&sheet, &mut out)?,
                ParSheetFormat::Json => {
                    serde_json::to_writer_pretty(&mut out, &sheet)?;
                    out.write_all(b"\n")?;
                }
            }
            out.flush()?;
            Ok(())
        }
        Command::RunSummary { path, ordinal } => {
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
            Ok(())
        }
        Command::Legacy { path, round_id } => {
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
                        Payload::RoundCompleted {} => {
                            println!("Gross return {}", event.running_total.0);
                        }
                        _ => {}
                    }
                }
            }
            Ok(())
        }
    }
}
