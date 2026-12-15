mod admit;
mod exact;
mod fixtures;
mod model;
mod sample;

use std::time::Instant;

use admit::*;
use exact::*;
use model::*;
use sample::*;

#[cfg(test)]
mod tests;

fn time<T>(label: &str, step: impl FnOnce() -> Result<T>) -> Result<T> {
    let start = Instant::now();
    let value = step()?;
    println!(
        "timing {label} {:.3} ms",
        start.elapsed().as_secs_f64() * 1000.0
    );
    Ok(value)
}

fn compact_encoding(model: &Model) -> Vec<u8> {
    let mut encoded = vec![COMPACT_REVISION, model.width() as u8];
    for strip in &model.strips {
        encoded.extend((strip.len() as u16).to_be_bytes());
        encoded.extend(strip);
    }
    encoded
}

fn json_strips(model: &Model) -> String {
    format!("{:?}", model.strips).replace(' ', "")
}

fn verify_masses(exact: &Distribution, denominator: u128, moment: u128) -> Result<()> {
    assert_eq!(exact.draws, denominator);
    assert_eq!(
        exact.masses.values().copied().try_fold(0, add)?,
        denominator
    );
    assert_eq!(exact.moment()?, moment);
    Ok(())
}

fn compare_methods(model: &Model, admission: &Admission, windows: &Windows) -> Result<()> {
    let scorer = Scorer::new(model);
    let exact_rtp = time("independent marginal RTP", || marginal(&scorer, windows))?;
    let denominator = model.raw_states()?;
    let mut result = None;
    let mut compared_work = admission.reserved_work;
    for (method, cost) in [
        ("raw enumeration", Some(&admission.raw)),
        ("grouped windows", Some(&admission.grouped)),
        ("full count convolution", admission.counts.as_ref()),
    ] {
        let Some(cost) = cost else {
            continue;
        };
        if cost.check(admission.common_bytes).is_err() {
            println!("method={method} admission=skipped estimate={cost:?}");
            continue;
        }
        compared_work = add(compared_work, cost.work)?;
        cap(compared_work, WORK, Error::Work)?;
        let dist = match method {
            "raw enumeration" => time(method, || brute(model))?,
            "grouped windows" => time(method, || grouped(&scorer, windows))?,
            _ => {
                let (dist, sizes) = time(method, || convolved(&scorer, windows))?;
                println!("count_states_by_reel={sizes:?}");
                dist
            }
        };
        verify_masses(&dist, denominator, exact_rtp)?;
        if let Some(original) = &result {
            assert_eq!(original, &dist);
        }
        result = Some(dist);
    }
    Ok(())
}

fn print_forecast(label: &str, forecast: &Forecast) -> Result<()> {
    let dist = &forecast.dist;
    let hits = dist.draws - dist.masses.get(&0).copied().unwrap_or(0);
    let sparse: Vec<_> = dist
        .masses
        .keys()
        .copied()
        .filter(|&key| matches!(forecast.support(key), Support::Sparse(_)))
        .collect();
    let divisor = mul(mul(100, forecast.stakes)?, forecast.denominator)?;
    println!(
        "{label} method={:?} exact_rtp={}/{} raw_hundredths_moment={} exact_stop_mass={} stakes={} hits={hits}/{} concurrent_lines={}/{} sparse={sparse:?}\nmasses={:?}",
        forecast.method,
        forecast.moment,
        divisor,
        forecast.moment,
        forecast.denominator,
        forecast.stakes,
        dist.draws,
        dist.multiple_lines,
        dist.draws,
        dist.masses,
    );
    Ok(())
}

fn case(model: Model, name: &str, any: bool) -> Result<()> {
    let job = Job {
        candidates: 16,
        trials: 4096,
        pairs: 1,
        pool: 100,
        trace: 2048,
        ..Job::default()
    };
    let (admission, windows) = time("preflight", || preflight(&model, job))?;
    let lengths: Vec<_> = model.strips.iter().map(Vec::len).collect();
    let diversity: Vec<_> = windows.iter().map(|reel| reel.len()).collect();
    let compact = compact_encoding(&model);
    assert_eq!(compact.len() as u128, admission.wire.compact_strips);
    assert_eq!(
        json_strips(&model).len() as u128,
        admission.wire.json_strips
    );
    let digest = format!("{:x}", sha2::Sha256::digest(compact));
    println!(
        "case={name} lengths={lengths:?} distinct_windows={diversity:?} compact_sha256={digest}\n{admission:?}",
    );
    for domain in [
        Domain::Generation,
        Domain::Forecast,
        Domain::Trial,
        Domain::Shuffle,
    ] {
        let vector = stops(&model, domain, SEED)?;
        println!(
            "stream_revision={STREAM_REVISION} domain={domain:?} seed={SEED} stops={:?}",
            &vector[..model.width()]
        );
    }
    compare_methods(&model, &admission, &windows)?;

    let source = time("source ordinary forecast", || forecast(&model, job.samples))?;
    let change = if model.width() == 6 {
        (1, 1, 6)
    } else {
        let reel = model.width() / 2;
        let to = model.strips[reel]
            .iter()
            .position(|&symbol| symbol != model.strips[reel][0])
            .unwrap();
        (reel, 0, to)
    };
    assert_ne!(
        model.strips[change.0][change.1],
        model.strips[change.0][change.2]
    );
    let variant = swapped(&model, change);
    let paired = time("paired ordinary forecasts (both legs)", || {
        Ok((
            forecast(&model, job.samples)?,
            forecast(&variant, job.samples)?,
        ))
    })?;
    assert_eq!(source, paired.0);
    let estimated = paired.0.method == Method::Sampled || paired.1.method == Method::Sampled;
    let hit_rate = |forecast: &Forecast| {
        1.0 - forecast.dist.masses.get(&0).copied().unwrap_or(0) as f64 / forecast.dist.draws as f64
    };
    println!(
        "paired swap={:?} hit_delta={:+.9} estimated={estimated} same_stops={}",
        change,
        hit_rate(&paired.1) - hit_rate(&paired.0),
        paired.0.method == Method::Sampled && paired.1.method == Method::Sampled
    );
    print_forecast("source", &source)?;
    print_forecast("paired", &paired.1)?;

    let (low, high) = if any { (100, 200) } else { (0, 100) };
    let quotas = Masses::from([(low, 20), (high, 80)]);
    let result = time("arrangement search including ordinary recheck", || {
        search(&model, job, &quotas)
    })?;
    println!("fixed quotas={quotas:?} search={result:?}");
    Ok(())
}

fn oracle() -> Result<()> {
    for any in [false, true] {
        for reordered in [false, true] {
            let model = fixtures::reference(any, reordered);
            let (admission, windows) = preflight(&model, Job::default())?;
            compare_methods(&model, &admission, &windows)?;
            let report = forecast(&model, Job::default().samples)?;
            print_forecast(
                &format!("reference any={any} reordered={reordered}"),
                &report,
            )?;
        }
    }
    let mut longer = fixtures::competing(4, 3);
    longer.tiers[1][0].1 = 900;
    for model in [longer, fixtures::competing(3, 3)] {
        let (admission, windows) = preflight(&model, Job::default())?;
        compare_methods(&model, &admission, &windows)?;
        let model = &model;
        let stops = [0; COLS];
        let Rules::Lines(direction, paths) = &model.rules else {
            unreachable!()
        };
        println!(
            "both width={} winner={:?}",
            model.width(),
            Scorer::new(model).line(&model.grid(&stops), &paths[0], *direction)
        );
    }
    for length in [16, 256] {
        let model = fixtures::rare(length);
        let exact = forecast(&model, Job::default().samples)?;
        let sample = time("oracle ordinary sample", || {
            sampled(
                &Scorer::new(&model),
                Domain::Forecast,
                Job::default().samples,
            )
        })?;
        let estimate = Forecast {
            method: Method::Sampled,
            dist: sample,
            ..exact
        };
        println!(
            "oracle length={length} exact_support={} sample_support={:?} exact_stop_mass={}",
            estimate.moment / 100,
            estimate.support(100),
            estimate.denominator
        );
        print_forecast("oracle estimate", &estimate)?;
    }
    Ok(())
}

use sha2::Digest as _;

fn run() -> Result<()> {
    let name = std::env::args().nth(1).unwrap_or_else(|| "oracle".into());
    match name.as_str() {
        "oracle" => oracle(),
        "lines-5x3" => case(fixtures::small(false), &name, false),
        "any-5x3" => case(fixtures::small(true), &name, true),
        "lines-6x5" => case(fixtures::large(false), &name, false),
        "any-6x5" => case(fixtures::large(true), &name, true),
        _ => {
            eprintln!("Usage: reel-strips-bench [oracle|lines-5x3|any-5x3|lines-6x5|any-6x5]");
            Err(Error::Spec)
        }
    }
}

fn main() {
    if let Err(error) = run() {
        eprintln!("study error: {error:?}");
        std::process::exit(1);
    }
}
