"""Synthetic failure projection checks; execute only in qualification CI."""
import json
import unittest
from diagnostics_v2 import classify, failure_progress, source_message_matches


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

    def test_native_request_signals_do_not_export_arbitrary_values(self):
        private = "SYNTHETIC_PRIVATE_SENTINEL_78254"
        projected = classify("thread/start failed: Invalid request: unknown variant " + private + " approvalPolicy")
        self.assertEqual(projected["nativeFailureSignals"], ["thread/start", "unknown variant", "Invalid request", "approvalPolicy"])
        self.assertNotIn(private, json.dumps(projected))
        self.assertEqual(classify(private)["nativeFailureSignals"], [])

    def test_source_matches_export_locations_only(self):
        private = "SYNTHETIC_PRIVATE_SENTINEL_78254"
        message = "Native request failed before initialization"
        catalog = [(message, "src/example.ts", 12)]
        projected = source_message_matches(message + private, catalog)
        self.assertEqual(projected, [{"source": "src/example.ts", "line": 12}])
        self.assertNotIn(private, json.dumps(projected))
        self.assertNotIn(message, json.dumps(projected))
        self.assertEqual(source_message_matches(private, catalog), [])
        self.assertEqual(source_message_matches(None, catalog), [])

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
