"""Focused behavior and mutation checks for the published v2 fixtures."""
from copy import deepcopy
from fractions import Fraction as Q
import json
from pathlib import Path
import unittest

from jsonschema import ValidationError

from oracle import ContractError, Evaluator, complexity
from validate import (
    BUNDLE_LIMIT, REQUEST_LIMIT, RESPONSE_LIMIT, body_fits, check_safe_numbers, compact,
    dispatch, pack_values, parse, shape, unpack_values, validated_exchange,
)

HERE = Path(__file__).parent


class ContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        exchanges = json.loads((HERE / "examples.json").read_text(encoding="utf-8"))
        cls.examples = {e["name"]: e for e in exchanges}

    def example(self, name):
        return deepcopy(self.examples[name])

    def body(self, name):
        return self.example(name)["response"]["body"]

    def assert_code(self, code, call, *args):
        with self.assertRaises(ContractError) as raised:
            call(*args)
        self.assertEqual(raised.exception.code, code)

    def test_fair_line_forecast(self):
        forecast = self.body("fair-line-forecast")
        # Of the eight equiprobable grids, AAA returns three and BBB returns one.
        self.assertEqual(
            [(entry["key"], entry["mass"]) for entry in forecast.get("entries", [])],
            [("0/1", "6"), ("1/1", "1"), ("3/1", "1")],
        )
        self.assertEqual(forecast["denominator"], "8")
        self.assertEqual(forecast["expectedRtp"], "50/1")
        self.assertEqual(forecast["hitRate"], "25/1")

    def test_full_trace_with_later_discards_and_original_order(self):
        result = self.body("complete-with-later-discards")
        trace = unpack_values("H", result["drawKeys"])
        self.assertEqual(result["keys"], ["0/1", "1/1", "3/1"])
        self.assertEqual(result["keyFillAt"], [3, 30, 2])
        self.assertEqual(result["lastFillAt"], 30)
        self.assertEqual(len(trace), 36)
        self.assertEqual(unpack_values("I", result["shuffledSeeds"]), [0, 1, 2, 29])
        self.assertTrue(all(result["checks"].values()))
        self.assertEqual(self.body("compare-edited-order")["sharedSeeds"], 3)

    def test_estimated_unseen_outcome_comes_from_a_real_grid(self):
        run = self.body("sampled-run-with-unseen-key")
        detail = self.body("detail-shared-winning-lines")
        self.assertEqual([e["key"] for e in run["plan"]["forecast"]["entries"]], ["0/1", "1/2"])
        self.assertEqual(run["keys"], ["0/1", "1/2", "1/1"])
        self.assertEqual(unpack_values("H", run["drawKeys"]), [0, 2, 0])
        self.assertEqual(run["candidates"]["counts"], [2, 0, 1])
        self.assertEqual(run["retained"]["counts"], [1, 0, 0])
        self.assertEqual(detail["seed"], 513576)
        self.assertEqual(detail["key"], "1/1")
        self.assertEqual([a["cells"] for a in detail["awards"]],
                         [[[0, 0], [0, 1], [0, 2]], [[0, 0], [1, 1], [1, 2]]])

    def test_measured_populations_and_profile_fit(self):
        short = self.body("short-run")
        self.assertIsNone(short["lastFillAt"])
        self.assertFalse(short["checks"]["poolSize"])
        empty = self.body("empty-run")
        self.assertEqual(empty["drawKeys"], "")
        self.assertEqual(empty["shuffledSeeds"], "")
        for field in ("rtpPercent", "hitPercent", "variance"):
            self.assertIsNone(empty["retained"][field])
        for profile, expected in (("low", [6, 0, 4, 0]), ("medium", [6, 1, 2, 1]),
                                  ("high", [6, 2, 0, 2])):
            fitted = self.body(f"ten-seed-fit-{profile}")
            self.assertEqual(fitted["projected"]["counts"], expected)
            self.assertEqual(fitted["fitResidual"], "0/1")

    def test_sampled_search_rechecks_selected_weights_on_ordinary_forecast(self):
        exchange = self.example("sampled-search-recheck")
        result = dispatch(exchange["request"])
        self.assertEqual(result["trials"][1]["estimate"]["estimatedDraws"], "317")
        self.assertEqual(result["source"]["estimatedDraws"], "1539")
        self.assertEqual([(step["index"], step["estimate"]["estimatedDraws"])
                          for step in result["finalists"]], [(1, "259"), (2, "1000"), (4, "1924")])
        self.assertEqual(result["selected"]["index"], 1)
        self.assertEqual(result["selected"]["estimate"]["estimatedDraws"], "259")
        self.assertEqual([w["weight"] for w in result["selected"]["estimate"]["weights"]], [2, 13, 1])

    def test_transport_limits_count_utf8_before_reading_json(self):
        for limit in (REQUEST_LIMIT, BUNDLE_LIMIT):
            raw = '"é"'.encode("utf-8")
            inclusive = raw + b" " * (limit - len(raw))
            self.assertEqual(parse(inclusive, limit), "é")
            self.assert_code("request_too_large", parse, inclusive + b" ", limit)
        for limit in (RESPONSE_LIMIT, BUNDLE_LIMIT):
            value = "é" + " " * (limit - 4)
            body_fits(value, limit)
            self.assert_code("response_too_large", body_fits, value + " ", limit)
        request = self.example("fair-line-plan")["request"]
        raw = compact(request.pop("body"))
        request["rawBody"] = raw + " " * (REQUEST_LIMIT - len(raw.encode("utf-8")))
        self.assertEqual(dispatch(request), self.body("fair-line-plan"))
        request["rawBody"] += " "
        self.assert_code("request_too_large", dispatch, request)

    def test_malformed_and_noncanonical_encodings(self):
        for raw in (b'{"x":{"a":1,"a":2}}', b'{} {}', b'"\xff"', b'NaN', b'1e999', b'"\\ud800"'):
            with self.subTest(raw=raw):
                self.assert_code("malformed_json", parse, raw, REQUEST_LIMIT)
        self.assertEqual(pack_values("H", [0, 1, 1023]), "AAAAAQP/")
        self.assertEqual(pack_values("I", [0, 2**32 - 1]), "AAAAAP////8=")
        for invalid in ("AA", "AB==", "AAA=\n", "AA=="):
            with self.subTest(invalid=invalid), self.assertRaises(AssertionError):
                unpack_values("H", invalid)
        self.assertGreater(int(self.body("large-exact-supply-estimate")["estimatedDraws"]), 2**64)
        with self.assertRaises(AssertionError):
            check_safe_numbers({"nested": [2**53]})

    def test_versions_schema_and_quota_order_mutations(self):
        request = self.example("fair-line-plan")["request"]
        for field in ("api", "engine", "estimator", "fitter"):
            mutated = deepcopy(request)
            mutated["body"]["versions"][field] += 1
            self.assert_code("unsupported_api_version", dispatch, mutated)
        explicit = self.example("zero-quota-explicit-selection")["request"]
        counts = explicit["body"]["quotas"]["counts"]
        counts.reverse()
        self.assert_code("invalid_quotas", dispatch, explicit)
        counts.reverse()
        counts[0]["key"] = "0/2"
        self.assert_code("invalid_quotas", dispatch, explicit)
        bad = deepcopy(request["body"])
        bad["budget"] = True
        with self.assertRaises(ValidationError):
            shape("RunSpec", bad)
        bad["budget"] = 36.0
        with self.assertRaises(ValidationError):
            shape("RunSpec", bad)

    def test_nested_spec_errors_preserve_the_request_pointer(self):
        request = self.example("detail-shared-winning-lines")["request"]
        request["body"]["spec"]["seed"] = 2**32 - 1
        with self.assertRaises(ContractError) as raised:
            dispatch(request)
        self.assertEqual(raised.exception.code, "seed_range_overflow")
        self.assertEqual(raised.exception.path, "/spec/budget")

    def test_trace_order_fill_and_metric_mutations(self):
        def altered_trace(run):
            trace = unpack_values("H", run["drawKeys"])
            trace[0], trace[1] = trace[1], trace[0]
            run["drawKeys"] = pack_values("H", trace)
        mutations = {
            "trace order": altered_trace,
            "key order": lambda run: run["keys"].reverse(),
            "fill position": lambda run: run["keyFillAt"].__setitem__(0, 4),
            "final fill": lambda run: run.update(lastFillAt=31),
            "candidate count": lambda run: run["candidates"]["counts"].__setitem__(0, 99),
            "plan estimate": lambda run: run["plan"].update(estimatedDraws="9"),
            "verdict": lambda run: run["checks"].update(quotas=False),
        }
        for name, mutate in mutations.items():
            exchange = self.example("complete-with-later-discards")
            mutate(exchange["response"]["body"])
            with self.subTest(mutation=name), self.assertRaises(AssertionError):
                validated_exchange(exchange)

    def test_replay_round_trip_and_tampered_evidence(self):
        request = self.example("replay-edited")["request"]
        baseline = dispatch(request)
        original = request["body"]
        repr_order = {"title": original["title"], **original}
        raw = json.dumps(repr_order, ensure_ascii=True, indent=2)
        self.assertEqual(dispatch({"path": request["path"], "rawBody": raw}), baseline)
        presentation = deepcopy(original)
        syms = presentation["spec"]["model"]["symbols"]
        syms[0].update(name="Redesigned A", art="new-art")
        syms.reverse()
        presentation["title"] = "Renamed"
        result = dispatch({"path": request["path"], "body": presentation})
        self.assertEqual(result["fingerprint"], baseline["fingerprint"])
        self.assertEqual(result["run"], baseline["run"])
        self.assertEqual(result["spec"], presentation["spec"])
        changes = {
            "order": lambda body: body.update(shuffledSeeds=pack_values(
                "I", reversed(unpack_values("I", body["shuffledSeeds"])))),
            "plan": lambda body: body["plan"].update(limitingKey="0/1"),
            "fingerprint": lambda body: body.update(fingerprint="0" * 64),
            "kind": lambda body: body.update(kind="diagnostic"),
            "checks": lambda body: body["checks"].update(rtp=False),
        }
        for name, mutate in changes.items():
            changed = deepcopy(request)
            mutate(changed["body"])
            with self.subTest(field=name):
                self.assert_code("bundle_mismatch", dispatch, changed)

    def test_both_prioritizes_length_before_award(self):
        model = {
            "columns": 7, "rows": 1,
            "symbols": [
                {"id": "a", "name": "A", "art": "a", "weight": 1,
                 "tiers": [{"count": 3, "award": 100}]},
                {"id": "b", "name": "B", "art": "b", "weight": 1,
                 "tiers": [{"count": 3, "award": 200}]},
            ],
            "rules": {"mode": "lines", "direction": "both", "paths": [[0] * 7]},
        }
        self.assertTrue(complexity(model))
        evaluator = Evaluator(model)
        self.assertEqual(evaluator.key(evaluator.raw((0, 0, 0, 0, 1, 1, 1))), Q(1))
        model["columns"] = 6
        model["rules"]["paths"] = [[0] * 6]
        evaluator = Evaluator(model)
        self.assertEqual(evaluator.key(evaluator.raw((0, 0, 0, 1, 1, 1))), Q(2))


if __name__ == "__main__":
    unittest.main()
