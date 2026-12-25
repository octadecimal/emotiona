"""Exercise the contract with hand-derived payouts, independent trials and real byte counts."""

import base64
from copy import deepcopy
from fractions import Fraction as Q
from hashlib import sha256
from itertools import product
from struct import pack
import unittest

from jsonschema import ValidationError

from contract_support import BUNDLE_LIMIT, HERE, REQUEST_LIMIT, RESPONSE_LIMIT, legacy, load, shape
from reel_oracle import ContractError
from run_oracle import forecast_fingerprint, run
from validate import dispatch


class ReelContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.examples = {e["name"]: e for e in load(HERE / "examples.json")}

    def body(self, name):
        return self.examples[name]["response"]["body"]

    def request(self, name):
        return deepcopy(self.examples[name]["request"])

    def test_forecast_accepts_strips_without_weights(self):
        body = self.request("lines-aabb")["body"]
        self.assertIsNone(shape("ForecastRequest", body))
        body["model"]["symbols"][0]["weight"] = 1
        with self.assertRaises(ValidationError):
            shape("ForecastRequest", body)

    def test_reference_masses_have_one_denominator_and_exact_percentages(self):
        expectations = {
            "lines-aabb": ({"0/1": 49, "4/1": 14, "8/1": 1}, "100/1", "375/16", "25/16"),
            "lines-abab": ({"0/1": 48, "4/1": 16}, "100/1", "25/1", "0/1"),
            "any-aabb": ({"0/1": 22, "1/1": 42}, "525/8", "525/8", None),
            "any-abab": ({"0/1": 20, "1/1": 44}, "275/4", "275/4", None),
        }
        for name, expected in expectations.items():
            with self.subTest(name=name):
                actual = dispatch(self.request(name))
                self.assertEqual(actual["denominator"], "64")
                counts = {e["key"]: int(e["mass"]) for e in actual["entries"]}
                self.assertEqual((counts, actual["expectedRtp"], actual["hitRate"],
                                  actual["multiLineHitRate"]), expected)

    def test_sampled_any_pays_keeps_independent_exact_mean(self):
        actual = dispatch(self.request("sampled-any-exact-marginal"))
        # Exactly one visible A is possible on each of the first three reels
        # at 3 of 16 stops. All other reels and symbols cannot contribute.
        self.assertEqual(actual["expectedRtp"], "675/1024")
        self.assertEqual(actual["algorithm"], "sampled")
        self.assertIsNone(actual["multiLineHitRate"])

    def test_sampled_unseen_return_still_records_true_outcome(self):
        actual = dispatch(self.request("sampled-run-new-key"))
        self.assertEqual(actual["keys"], ["0/1", "1/1"])
        self.assertEqual(actual["candidates"]["counts"], [0, 1])
        self.assertEqual(actual["retained"]["count"], 0)
        self.assertEqual(actual["drawKeys"], "AAE=")
        self.assertEqual(actual["plan"]["quotas"], [{"key": "0/1", "count": 1}])

    def test_starter_recovery_and_edit_keep_original_playback(self):
        short = dispatch(self.request("starter-shortfall"))
        recovered = dispatch(self.request("starter-recovery"))
        edited = dispatch(self.request("starter-verified-swap"))
        detail = dispatch(self.request("starter-winning-detail"))
        self.assertEqual((short["retained"]["count"], short["lastFillAt"]), (3, None))
        self.assertEqual((recovered["retained"]["count"], recovered["lastFillAt"]), (4, 4))
        self.assertTrue(all(recovered["checks"].values()))
        self.assertEqual(legacy.unpack_values("I", recovered["shuffledSeeds"]), [17, 19, 18, 20])
        self.assertEqual(legacy.unpack_values("I", edited["shuffledSeeds"]), [17, 19, 21, 20])
        self.assertEqual((detail["seed"], detail["stops"], detail["key"]), (18, [2, 5, 0, 3, 5], "2/1"))
        exported = dispatch(self.request("export-starter-recovery"))
        self.assertEqual(exported["fingerprint"], "ae94cd2eba3b86d903f222e367c2fabcea2c48660e6ae571ae44976b1f739cc5")
        self.assertEqual(dispatch(self.request("replay-starter-recovery"))["run"], recovered)

    def test_rotating_changes_hash_but_presentation_does_not(self):
        original = self.body("export-starter-recovery")
        relabeled = self.body("export-relabeled-starter")
        rotated = self.body("export-rotated-starter")
        self.assertEqual(original["fingerprint"], relabeled["fingerprint"])
        self.assertNotEqual(original["fingerprint"], rotated["fingerprint"])
        self.assertEqual(original["plan"]["forecast"], rotated["plan"]["forecast"])
        hashes = [forecast_fingerprint(b["spec"]["versions"], b["spec"]["model"])
                  for b in (original, relabeled, rotated)]
        self.assertEqual(hashes[0], hashes[1])
        self.assertNotEqual(hashes[0], hashes[2])

    def test_frozen_variance_uses_original_fit_not_current_strip(self):
        frozen = dispatch(self.request("frozen-variance-original-fit"))
        self.assertEqual(frozen["targetVariance"], "11/1")
        self.assertEqual(frozen["projected"]["variance"], "4/1")
        self.assertEqual(frozen["quotas"], [{"key": "0/1", "count": 2}, {"key": "4/1", "count": 2}])
        with self.assertRaisesRegex(ContractError, "infeasible_targets"):
            dispatch(self.request("unfrozen-variance-refit-fails"))

    def test_arrangement_trial_masses_and_ordinary_rechecks(self):
        # For these 4-stop reels the top two bits select the stop with no retry.
        # Count A directly on all 4,096 shared grids and independently enumerate
        # the 64 possible ordinary grids. No scorer, proposals or ticket code is shared.
        positions = [
            tuple(sha256(b"emotiona-reel-v" + pack(">BBQI", 1, 2, counter, reel) + bytes(3))
                  .digest()[0] >> 6 for reel in range(3))
            for counter in range(20_261_215, 20_261_215 + 4_096)
        ]

        def wins(strips, indices):
            return sum(strip[(stop + row) % 4] == 0
                       for strip, stop in zip(strips, indices) for row in (0, 1)) >= 3

        for name, selected, normal_masses in (
            ("arrangement-first", 6, [42, 44]),
            ("arrangement-chain", 2, [44, 48]),
            ("arrangement-no-improvement", 0, [42, 42]),
        ):
            with self.subTest(name=name):
                request = self.request(name)
                original = request["body"]["spec"]["model"]["strips"]
                actual = dispatch(request)
                self.assertEqual(actual["selected"]["index"], selected)
                previous = None
                swaps = {0: original}
                for trial in actual["trials"]:
                    change = trial["swap"]
                    strips = deepcopy(original)
                    if change is not None:
                        triplet = (change["reel"], change["from"], change["to"])
                        self.assertTrue(previous is None or previous < triplet)
                        previous = triplet
                        reel, a, b = triplet
                        self.assertNotEqual(strips[reel][a], strips[reel][b])
                        strips[reel][a], strips[reel][b] = strips[reel][b], strips[reel][a]
                    swaps[trial["index"]] = strips
                    paid = sum(wins(strips, p) for p in positions)
                    for entry in trial["estimate"]["supply"]:
                        self.assertEqual(int(entry["mass"]), paid if entry["key"] == "1/1" else 4096 - paid)
                ordinary = [actual["source"], *actual["finalists"]]
                self.assertEqual([sum(wins(swaps[step["index"]], p) for p in product(range(4), repeat=3))
                                  for step in ordinary], normal_masses)
                self.assertEqual([int(step["forecast"]["entries"][1]["mass"]) for step in ordinary], normal_masses)
        chain = dispatch(self.request("replay-chained-variant"))
        self.assertEqual(chain["spec"]["fitBasis"], self.body("arrangement-first")["selected"]["spec"]["fitBasis"])
        self.assertEqual(chain["run"], self.body("arrangement-chained-run"))

    def test_missing_trial_support_has_fill_but_no_bottleneck(self):
        result = dispatch(self.request("search-missing-trial-support"))
        absent = result["trials"][9]["estimate"]
        self.assertEqual(absent["supply"], [{"key": "1/1", "mass": "0", "support": "unseen"}])
        self.assertEqual(absent["estimatedFill"], 0)
        self.assertIsNone(absent["limitingRatio"])
        self.assertEqual(result["selected"]["index"], 0)

    def test_near_limit_compact_frozen_request_counts_both_quota_tables(self):
        request = self.request("frozen-variance-original-fit")
        body = request["body"]
        strips = [([i] * 5 + [5] * 8) * 19 for i in range(5)]
        symbols = [
            dict(id=f"s{i}", name=f"Symbol {i}", art="cherry",
                 tiers=[dict(count=digit + 2, award=digit * 4**i) for digit in range(1, 4)]
                 if i < 5 else [])
            for i in range(6)
        ]
        rotated = [strips[0][1:] + strips[0][:1], *strips[1:]]
        model = dict(columns=5, rows=8, strips=rotated, symbols=symbols, rules=dict(mode="any"))
        # Each reel contributes a single base-4 digit, giving all 1024 sums
        # from 0 to 1023 hundredths, including every unfunded return.
        quotas = [dict(key=legacy.rat(Q(i, 100)), count=int(i == 0)) for i in range(1024)]
        body.update(model=model, budget=1, poolSize=1, rtpMicros=0, hitMicros=0,
                    quotas=dict(mode="explicit", counts=quotas),
                    fitBasis=dict(strips=strips, quotaMode="explicit", quotas=quotas))
        shape("RunSpec", body)
        size = len(legacy.compact(body).encode("utf-8"))
        self.assertGreater(size, 60_000)
        self.assertLessEqual(size, REQUEST_LIMIT)
        self.assertEqual(dispatch(request)["quotas"], quotas)
        export_request = {
            "path": "/api/v3/export",
            "body": dict(spec=body, swaps=[], gameId="e9afced4-6168-4db7-96fc-a2fe3811ab33", title="Byte boundary"),
        }
        exported = dispatch(export_request)
        shape("Bundle", exported)
        self.assertGreater(len(legacy.compact(exported).encode("utf-8")), REQUEST_LIMIT)
        self.assertEqual(dispatch(dict(path="/api/v3/replay", body=exported))["spec"], body)
        # A larger common award increment expands canonical key text without
        # increasing the number of fields or changing the support structure.
        for symbol in symbols:
            for tier in symbol["tiers"]:
                tier["award"] *= 997
        for i, quota in enumerate(quotas):
            quota["key"] = legacy.rat(Q(997 * i, 100))
        shape("RunSpec", body)
        self.assertGreater(len(legacy.compact(body).encode("utf-8")), REQUEST_LIMIT)
        with self.assertRaisesRegex(ContractError, "request_too_large"):
            dispatch(request)

    def test_raw_byte_caps_include_frozen_inputs_and_file_framing(self):
        normal = self.request("frozen-variance-original-fit")
        exported = self.request("replay-chained-variant")
        for request, limit, definition in ((normal, REQUEST_LIMIT, "RunSpec"), (exported, BUNDLE_LIMIT, "Bundle")):
            with self.subTest(definition=definition):
                body = request.pop("body")
                # Multibyte presentation survives export/replay but contributes no hash bytes.
                model = body["spec"]["model"] if definition == "Bundle" else body["model"]
                model["symbols"][0]["name"] = "🍒" * 64
                shape(definition, body)
                compact = legacy.compact(body)
                raw = compact + (" " * (limit - len(compact.encode("utf-8"))))
                self.assertEqual(len(raw.encode("utf-8")), limit)
                dispatch(dict(request, rawBody=raw))
                with self.assertRaisesRegex(ContractError, "request_too_large"):
                    dispatch(dict(request, rawBody=raw + " "))
        with self.assertRaisesRegex(ContractError, "malformed_json"):
            legacy.parse(b'{"name":"\xff"}', REQUEST_LIMIT)

    def test_maximum_real_trace_and_retained_array_encode_under_response_cap(self):
        spec = self.request("all-losing-max-seed")["body"]
        spec.update(seed=0, budget=500_000, poolSize=500_000)
        # One three-row reel, with no A in the strip and a structurally valid A award.
        spec["model"].update(columns=1, rows=3, strips=[[1, 1, 1]], rules={"mode": "any"})
        result = run(spec)
        shape("Run", result)
        self.assertEqual(len(result["drawKeys"]), 1_333_336)
        self.assertEqual(len(result["shuffledSeeds"]), 2_666_668)
        self.assertEqual(len(base64.b64decode(result["drawKeys"], validate=True)), 1_000_000)
        self.assertEqual(len(base64.b64decode(result["shuffledSeeds"], validate=True)), 2_000_000)
        self.assertEqual(result["lastFillAt"], 500_000)
        self.assertEqual(len(set(legacy.unpack_values("I", result["shuffledSeeds"]))), 500_000)
        legacy.body_fits(result, RESPONSE_LIMIT)

    def test_encoded_response_cap_includes_all_trial_evidence(self):
        # Stress shape and transport with synthetic rational values. Real payout
        # keys are much shorter and are separately covered by executable runs.
        result = deepcopy(self.body("arrangement-first"))
        candidates = [deepcopy(result["trials"][0]) for _ in range(16)]
        result["trials"] = candidates
        key = "1/" + "9" * 1200
        row = {"key": key, "mass": "4096", "support": "observed"}
        for i, candidate in enumerate(candidates):
            candidate["index"] = i
            if i:
                candidate["swap"] = {"reel": 0, "from": 0, "to": i}
            candidate["estimate"]["supply"] = [row]
        base = len(legacy.compact(result).encode("utf-8"))
        stride = len(legacy.compact(row)) + 1
        rows = (RESPONSE_LIMIT - base) // stride
        for candidate in candidates:
            extra = min(1023, rows)
            candidate["estimate"]["supply"].extend([row] * extra)
            rows -= extra
        size = len(legacy.compact(result).encode("utf-8"))
        self.assertLessEqual(size, RESPONSE_LIMIT)
        self.assertGreater(size, RESPONSE_LIMIT - stride)
        shape("Search", result)
        legacy.body_fits(result, RESPONSE_LIMIT)
        last = candidates[-1]["estimate"]["supply"]
        self.assertLess(len(last), 1024)
        last.append(row)
        shape("Search", result)
        with self.assertRaisesRegex(ContractError, "response_too_large"):
            legacy.body_fits(result, RESPONSE_LIMIT)


if __name__ == "__main__":
    unittest.main()
