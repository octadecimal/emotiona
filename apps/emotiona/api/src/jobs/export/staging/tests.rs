use super::*;
use crate::jobs::{
    generation::{self, VerifiedProgress},
    store,
};
use emotiona_contract::{compute::ComputePool, generation::Generation, resolution::resolve_lines};
use emotiona_export::visual_kit::{
    VISUAL_KIT_MANIFEST_VERSION, VisualKitBundle, VisualKitManifest,
};
use serde_json::{json, value::RawValue};

const RUN: &str = "00000000000000000000000000000001";
const PACKAGE: &str = "10000000000000000000000000000001";

#[test]
fn verified_stage_is_fenced_if_cancelled_or_replaced_before_publish() {
    let dir = tempfile::tempdir().unwrap();
    let auth = Auth::open(dir.path()).unwrap();
    auth.create_member("test", "test").unwrap();
    let session = auth.sign_in("test", "test", "local").unwrap();
    let account = auth.authenticate(&session.token).unwrap().unwrap();
    let draft = RawValue::from_string(
        json!({
            "version":1,"evaluatorVersion":1,"streamVersion":1,"id":"draft","modeId":"base",
            "modes":[{
                "id":"base","symbols":["A"],"strips":[["A"],["A"],["A"],["A"],["A"]],
                "lines":[{"id":"middle","rows":[1,1,1,1,1]}],
                "awards":[{"symbolId":"A","count":5,"amount":["2"],"quantize":"exact"}]
            }]
        })
        .to_string(),
    )
    .unwrap();
    let prepared = generation::prepare(
        Some(&draft),
        None,
        serde_json::from_value(json!({
            "cap":"2000000","ranges":[],"exacts":[{"payout":"2000000",
            "probability":{"numerator":"1","denominator":"1"}}]
        }))
        .unwrap(),
        emotiona_contract::generation::Settings {
            seed_prefix: [0; 24],
            seed_budget: 1,
            evidence_seeds: 1,
            enumeration_limit: 1,
            max_retained: 1,
            retention_policy: Default::default(),
        },
        None,
    )
    .unwrap();
    store::enqueue_run(&auth, &account, RUN, prepared, None).unwrap();
    crate::jobs::worker::tick(&auth, false, || true).unwrap();
    let selection = Selection {
        owner: "test".into(),
        id: PACKAGE.into(),
        kind: Kind::Verified,
        supplements: Default::default(),
        input_digest: store::artifact(&auth, &account, RUN, "input", false)
            .unwrap()
            .0,
        result_digest: store::artifact(&auth, &account, RUN, "result", false)
            .unwrap()
            .0,
    };

    for cancelled in [true, false] {
        let competing = Selection {
            id: "10000000000000000000000000000002".into(),
            owner: selection.owner.clone(),
            kind: selection.kind,
            supplements: selection.supplements,
            input_digest: selection.input_digest.clone(),
            result_digest: selection.result_digest.clone(),
        };
        let owner = account.account_id;
        const ALLOWANCE: i64 = 16 * 1024;
        write(&auth, |tx, now| {
            let (used, _) = retention::reserved(tx, owner, retention::QuotaScope::Real)?;
            retention::reserve(
                tx,
                owner,
                "existing",
                retention::OWNER_BYTES - used - ALLOWANCE,
                now + 60,
                now,
            )
        })
        .unwrap();
        let stage = Stage::begin(&auth, &account, RUN, &selection).unwrap();
        assert_eq!(stage.max_bytes as i64, ALLOWANCE);
        assert!(matches!(
            Stage::begin(&auth, &account, RUN, &competing),
            Err(Error::Limit("storage_bytes"))
        ));
        assert!(matches!(
            stage.write(&vec![0; stage.max_bytes + 1]),
            Err(Error::ExportSize)
        ));
        let pool = ComputePool::new(2).unwrap();
        let source = &stage.source;
        let progress = VerifiedProgress::restore_with_pool(
            &source.input,
            &source.math_hash,
            source.cursor,
            &source.checkpoint,
            &pool,
        )
        .unwrap();
        let (origin, candidate) = progress
            .stage_package(
                selection.kind,
                emotiona_export::Origin {
                    run_id: RUN.into(),
                    revision_id: None,
                    input_digest: selection.input_digest.clone(),
                    result_digest: selection.result_digest.clone(),
                },
                selection.supplements,
                None,
                stage.max_bytes,
            )
            .unwrap();
        stage.write(&candidate).unwrap();
        let reserved: i64 = auth
            .db()
            .query_row(
                "SELECT bytes FROM artifact_reservations WHERE owner = ?1 AND key = ?2",
                (owner, &stage.key),
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(reserved, candidate.len() as i64);
        assert!(matches!(
            download(&auth, &account, RUN, PACKAGE),
            Err(Error::Missing)
        ));
        let verified = stage.reopen().unwrap();
        progress
            .check_package(
                &verified,
                selection.kind,
                &origin,
                selection.supplements,
                None,
                &pool,
            )
            .unwrap();
        // A package must hold exactly the visual kit that was authorized for it.
        let kit = VisualKitBundle::new(
            VisualKitManifest {
                version: VISUAL_KIT_MANIFEST_VERSION,
                theme_kit: Default::default(),
                symbols: vec![],
                logo: None,
            },
            Default::default(),
        )
        .unwrap();
        assert!(matches!(
            progress.check_package(
                &verified,
                selection.kind,
                &origin,
                selection.supplements,
                Some(&kit),
                &pool,
            ),
            Err(Error::ExportBlocked(_))
        ));
        if cancelled {
            let substituted = resolve_lines(&draft.get().replace("\"A\"", "\"B\"")).unwrap();
            let foreign = Generation::prepare(
                &substituted,
                &serde_json::from_value(json!({
                    "cap":"2000000","ranges":[],"exacts":[{"payout":"2000000",
                    "probability":{"numerator":"1","denominator":"1"}}]
                }))
                .unwrap(),
                emotiona_contract::generation::Settings {
                    seed_prefix: [0; 24],
                    seed_budget: 1,
                    evidence_seeds: 1,
                    enumeration_limit: 1,
                    max_retained: 1,
                    retention_policy: Default::default(),
                },
            )
            .unwrap();
            let mut discovery = foreign.start();
            foreign.scan(&mut discovery, 0..1).unwrap();
            let foreign_archive = emotiona_export::encode_run_package(
                selection.kind,
                origin.clone(),
                &foreign,
                &substituted,
                &discovery,
                usize::MAX,
            )
            .unwrap();
            emotiona_export::read_run_package(foreign_archive.as_slice(), None).unwrap();
            assert!(matches!(
                progress.check_package(
                    &foreign_archive,
                    selection.kind,
                    &origin,
                    selection.supplements,
                    None,
                    &pool,
                ),
                Err(Error::ExportBlocked(_))
            ));
            cancel(&auth, &account, RUN, PACKAGE).unwrap();
        } else {
            let mut replacement = verified.clone();
            replacement[0] ^= 1;
            auth.db()
                .execute(
                    "UPDATE export_packages SET bytes = ?1 WHERE id = ?2",
                    (replacement, PACKAGE),
                )
                .unwrap();
        }
        assert!(matches!(
            stage.publish(&verified, &AtomicBool::new(false)),
            Err(Error::Conflict)
        ));
        assert!(matches!(
            download(&auth, &account, RUN, PACKAGE),
            Err(Error::Missing)
        ));
        stage.discard();
        write(&auth, |tx, _| {
            retention::release_reservation(tx, owner, "existing")?;
            Ok(())
        })
        .unwrap();
        let remaining: i64 = auth.db().query_row(
            "SELECT (SELECT count(*) FROM artifact_reservations) + (SELECT count(*) FROM generation_read_leases)",
            [], |row| row.get(0),
        ).unwrap();
        assert_eq!(remaining, 0);
    }
}
