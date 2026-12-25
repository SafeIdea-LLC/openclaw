"""Synthetic failure projection checks; execute only in qualification CI."""
import json
import unittest
from diagnostics_v2 import failure_progress


class FailureProgressTest(unittest.TestCase):
    def test_failure_is_classified_without_exporting_payload(self):
        private = "SYNTHETIC_PRIVATE_SENTINEL_78254"
        result = {"phases": [{"terminal": {
            "state": "error", "errorKind": "unknown",
            "errorMessage": "invalid request: " + private,
            "errorDetail": {"providerErrorMessagePreview": "unknown model " + private},
            "message": private,
        }}], "children": [private], "parentYields": 0}
        projected = failure_progress(result)
        self.assertNotIn(private, json.dumps(projected))
        terminal = projected["terminals"][0]
        self.assertEqual(terminal["state"], "error")
        self.assertIn("request-invalid", terminal["error"]["categories"])
        self.assertIn("model-unavailable", terminal["providerDetail"]["providerErrorMessagePreview"]["categories"])
        self.assertEqual(projected["counts"]["children"], 1)
        self.assertEqual(projected["counts"]["parentYields"], 0)

    def test_untrusted_types_and_values_stay_bounded(self):
        projected = failure_progress({"phases": [None, {"terminal": {
            "state": ["private"], "errorKind": {"private": True}, "errorMessage": 12,
        }}], "parentYields": True})
        self.assertEqual(projected["terminals"][0]["state"], "UNAVAILABLE")
        self.assertEqual(projected["terminals"][0]["errorKind"], "UNAVAILABLE")
        self.assertIsNone(projected["counts"]["parentYields"])
        self.assertLess(len(json.dumps(projected)), 4096)


if __name__ == "__main__":
    unittest.main()
