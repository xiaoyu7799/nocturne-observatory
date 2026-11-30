"""Offline tests for the parser, allocation policy, and eligibility boundaries."""
import importlib.util
import json
from pathlib import Path
import re
import sys
from types import ModuleType, SimpleNamespace
import unittest


class Refused(Exception):
    pass


class Disagreement(Exception):
    pass


def strict_eq(query):
    leader = query()
    if leader != query():
        raise Disagreement()
    return leader


sdk = ModuleType("genlayer")
sdk.u256 = int
sdk.TreeMap = dict
sdk.gl = SimpleNamespace(
    Contract=object, vm=SimpleNamespace(UserError=Refused), message=SimpleNamespace(sender_address="scheduler"),
    public=SimpleNamespace(view=lambda f: f, write=lambda f: f),
    nondet=SimpleNamespace(web=SimpleNamespace(get=None)),
    eq_principle=SimpleNamespace(strict_eq=strict_eq),
)
spec = importlib.util.spec_from_file_location("nocturne", Path(__file__).parents[1] / "contracts" / "nocturne.py")
mod = importlib.util.module_from_spec(spec)
original = sys.modules.get("genlayer")
sys.modules["genlayer"] = sdk
try:
    spec.loader.exec_module(mod)
finally:
    if original is None:
        sys.modules.pop("genlayer", None)
    else:
        sys.modules["genlayer"] = original


def response(body, values, solar=None):
    solar = solar or [""] * len(values)
    rows = ["Target body name: Test (" + body + ")", "$$SOE"]
    rows.extend(f" 2026-Dec-03 {time}, {marker}, , 30.00, {value:.4f}," for time, value, marker in
                zip(["08:00", "08:15", "08:30", "08:45", "09:00"], values, solar))
    rows.append("$$EOE")
    return SimpleNamespace(status=200, body=json.dumps({"result": "\n".join(rows)}).encode())


class NocturneTests(unittest.TestCase):
    def setUp(self):
        self.contract = mod.Nocturne()
        self.contract.windows = {}
        self.contract.calendar = {}
        self.as_actor("scheduler")
        self.contract.open_window("Winter field", "2026-12-03T08", 20)
        self.heights = {"499": [30] * 5, "699": [55, 52, 24, 50, 41]}
        self.solar = {"499": [""] * 5, "699": [""] * 5}
        sdk.gl.nondet.web.get = self.get

    def apply(self):
        self.as_actor("applicant-a")
        self.contract.nominate(1, "699")
        self.as_actor("applicant-b")
        self.contract.nominate(1, "499")
        self.as_actor("scheduler")

    def as_actor(self, address):
        sdk.gl.message.sender_address = address

    def get(self, url):
        body = re.search(r"(?:\?|&)COMMAND=(\d+)", url)[1]
        return response(body, self.heights[body], self.solar[body])

    def window(self):
        return json.loads(self.contract.window(1))

    def test_best_minimum_wins_and_only_winner_claims(self):
        self.apply()
        self.contract.allocate(1)
        self.assertEqual(self.window()["winner"], "applicant-b")
        self.as_actor("applicant-a")
        with self.assertRaises(Refused):
            self.contract.claim(1)
        self.as_actor("applicant-b")
        self.contract.claim(1)
        with self.assertRaises(Refused):
            self.contract.claim(1)
        self.assertEqual(self.window()["state"], "RESERVED")

    def test_twilight_boundary(self):
        self.solar["699"][2] = "A"
        self.apply()
        self.contract.allocate(1)
        self.assertEqual(self.window()["reason"], "TWILIGHT")
        self.assertEqual(self.window()["state"], "UNALLOCATED")

    def test_tie_uses_contract_application_order(self):
        self.heights["699"] = self.heights["499"]
        self.apply()
        self.contract.allocate(1)
        self.assertEqual(self.window()["winner"], "applicant-a")

    def test_no_eligible_target(self):
        self.heights["699"][-1] = 19.9999
        self.heights["499"][-1] = 19.9999
        self.apply()
        self.contract.allocate(1)
        self.assertEqual(self.window()["reason"], "TARGET_BELOW_FLOOR")

    def test_incomplete_and_unavailable_source_keep_window_open(self):
        self.as_actor("applicant-a")
        for value in [SimpleNamespace(status=503, body=b""), response("699", [20] * 4),
                      response("499", [20] * 5), response("699", [20] * 5, ["?"] * 5)]:
            sdk.gl.nondet.web.get = lambda _: value
            with self.assertRaises(Refused):
                self.contract.nominate(1, "699")
            self.assertEqual(self.window()["state"], "OPEN")
            self.assertEqual(self.window()["candidates"], [])

    def test_validator_disagreement_does_not_write_evidence(self):
        self.as_actor("applicant-a")
        values = iter([response("699", [40] * 5), response("699", [42] * 5)])
        sdk.gl.nondet.web.get = lambda _: next(values)
        with self.assertRaises(Disagreement):
            self.contract.nominate(1, "699")
        self.assertEqual(self.window()["state"], "OPEN")
        self.assertEqual(self.window()["candidates"], [])

    def test_duplicate_window_and_nomination(self):
        self.apply()
        with self.assertRaises(Refused):
            self.contract.open_window("Duplicate", "2026-12-03T08", 20)
        self.as_actor("applicant-b")
        with self.assertRaises(Refused):
            self.contract.allocate(1)
        with self.assertRaises(Refused):
            self.contract.nominate(1, "599")

    def test_source_failure_does_not_register_an_application(self):
        self.as_actor("applicant-a")
        sdk.gl.nondet.web.get = lambda _: SimpleNamespace(status=503, body=b"")
        with self.assertRaises(Refused):
            self.contract.nominate(1, "699")
        self.assertEqual(self.window()["candidates"], [])

    def test_utc_month_boundary_and_invalid_hour(self):
        start = mod.parse_start("2026-12-31T23")
        self.assertEqual(mod.expected_rows(start)[-1], "2027-Jan-01 00:00")
        with self.assertRaises(Refused):
            mod.parse_start("2026-02-29T09")


if __name__ == "__main__":
    unittest.main()
