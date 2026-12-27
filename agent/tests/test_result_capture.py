import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from etas_agent.etas_client import EtasClientUploader
from etas_agent.job_store import JobStore
from etas_agent.models import JobRecord, JobState, SubmitMode, TransmissionSummary, ValidationSummary


class ResultCaptureTest(unittest.TestCase):
    def test_post_credentials_are_ephemeral(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            store = JobStore(root)
            record = JobRecord("sample", "sample.DTR", SubmitMode.TRANSMIT, state=JobState.SUCCESS)
            record.transmission.result_form_json = "sensitive example"
            with patch("etas_agent.job_store.time.monotonic", return_value=100):
                store.create(record)
                self.assertEqual(store.get("sample").transmission.result_form_json, "sensitive example")
            self.assertNotIn("sensitive example", (root / "sample.json").read_text("utf-8"))
            with patch("etas_agent.job_store.time.monotonic", return_value=1001):
                expired = store.get("sample")
                self.assertEqual(expired.transmission.result_form_json, "")
                self.assertEqual(expired.state, JobState.SUCCESS)

    def test_capture_failure_cannot_change_a_completed_submission(self):
        with tempfile.TemporaryDirectory() as folder:
            sample = Path(folder) / "sample.TXT"
            sample.write_text("sample")
            uploader = EtasClientUploader(SimpleNamespace(capture_result_link=True))
            for name in ("_get_or_launch_window", "_login", "_close_guide_popup",
                         "_open_submission_screen", "_add_files", "_wait_added_files",
                         "_close_analysis_result_popup"):
                setattr(uploader, name, Mock())
            uploader._wait_validation = Mock(return_value=ValidationSummary(total=10, transferable=10))
            uploader._transmit = Mock(return_value=TransmissionSummary(total=10, succeeded=10))
            uploader._capture_result_form = Mock(side_effect=RuntimeError("no browser"))
            result = uploader.upload(files=[sample], username="demo", password="test", transmit=True)
            self.assertTrue(result.transmitted)
            self.assertEqual(result.transmission.succeeded, 10)
            self.assertEqual(result.transmission.result_form_json, "")
            uploader._capture_result_form.assert_called_once()
            uploader._transmit.assert_called_once()
            uploader.upload(files=[sample], username="demo", password="test", transmit=False)
            uploader._capture_result_form.assert_called_once()
