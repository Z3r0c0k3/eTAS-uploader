from __future__ import annotations

import hashlib
import io
import json
import tarfile
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from etas_agent.file_receiver import DtrFileReceiver
from etas_agent.gnc import GncConverter, OUTPUT_DIR
from etas_agent.models import DeviceType, JobRequest, JobState, UploadResult, ValidationSummary
from etas_agent.pipeline import JobPipeline
from etas_agent.ui import UiAutomationError


class GncTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = root = Path(directory.name)
        program = root / "vendor"
        program.mkdir()
        self.executable = program / "converter.exe"
        self.executable.write_bytes(b"stub")
        (program / "setconv.inf").write_bytes("PATH=F:\\;CARGU=개별화물자동차;PATH2=".encode("cp949"))
        (program / OUTPUT_DIR).mkdir()
        (program / OUTPUT_DIR / "old.txt").write_bytes(b"old")
        self.config = SimpleNamespace(
            input_dir=root, itr_input_dir=root, state_dir=root / ".agent",
            gnc_executable=self.executable, grpc_max_upload_bytes=4096,
        )
        self.converter = GncConverter(self.config)
        self.raw = root / "uuid.d20"
        self.raw.write_bytes(b"source")

    def test_receiver_and_device_type(self):
        blob = b"source"
        result = DtrFileReceiver(self.root, 4096).receive(
            file_name="uuid.d20", expected_size=len(blob),
            expected_sha256=hashlib.sha256(blob).hexdigest(), chunks=[blob],
        )
        self.assertTrue(result.already_existed)
        pipeline = JobPipeline(self.config)
        with self.assertRaises(ValueError):
            pipeline.submit(JobRequest("wrong", self.raw.name, "id", "pw"))
        _, created = pipeline.submit(JobRequest(
            "right", self.raw.name, "id", "pw", DeviceType.GNC_2000, original_file_name="MASTER.D20"
        ))
        self.assertTrue(created)
        self.assertEqual(pipeline.get("right").device_type, DeviceType.GNC_2000)

    def test_job_specific_copy_and_vehicle(self):
        def simulate(exe, folder, vehicle):
            self.assertNotEqual(exe, self.executable)
            self.assertEqual(vehicle, "개별화물자동차")
            self.assertEqual((exe.parent / "setconv.inf").read_text(encoding="cp949"),
                             f"PATH={folder};CARGU={vehicle};PATH2=")
            # The real converter can move MASTER.D20 into its own backup directory.
            (Path(folder.rstrip("\\")) / "MASTER.D20").unlink()
            out = exe.parent / OUTPUT_DIR
            out.mkdir()
            (out / "20260101-trip.txt").write_bytes(b"converted")
            (out / "unrelated.log").write_bytes(b"ignore")

        with patch.object(self.converter, "_run", side_effect=simulate):
            result = self.converter.convert("job", self.raw, "MASTER.D20")
        self.assertEqual(self.raw.read_bytes(), b"source")
        self.assertEqual([item.name for item in result.files], ["20260101-trip.txt"])
        self.assertEqual(Path(result.files[0].staged_path).read_bytes(), b"converted")
        self.assertEqual((self.executable.parent / OUTPUT_DIR / "old.txt").read_bytes(), b"old")

    def test_restart_removes_only_interrupted_job_copies(self):
        pipeline = JobPipeline(self.config)
        pipeline.submit(JobRequest(
            "interrupted", self.raw.name, "id", "pw", DeviceType.GNC_2000, original_file_name="trip.d20"
        ))
        work = self.config.state_dir / "work"
        saved = work / "interrupted" / "gnc" / "bak" / "trip.d20"
        saved.parent.mkdir(parents=True)
        saved.write_bytes(b"copy")
        other = work / "other"
        other.mkdir()
        restarted = JobPipeline(self.config)
        restarted.start()
        restarted.stop()
        self.assertEqual(restarted.get("interrupted").state, JobState.STALLED)
        self.assertFalse(self.raw.exists())
        self.assertFalse((work / "interrupted").exists())
        self.assertTrue(other.is_dir())
        self.assertTrue(self.executable.is_file())

    def test_completion_without_output_never_submits_stale_files(self):
        with patch.object(self.converter, "_run"), self.assertRaises(UiAutomationError) as caught:
            self.converter.convert("empty", self.raw, "file.d20")
        self.assertEqual(caught.exception.code, "GNC_NO_TXT")

    def test_rejects_wrong_or_unsafe_basename(self):
        for name in ("", "../bad.d20", "file.txt", "C:\\file.d20", "COM1.d20", "aux.D20"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.converter.convert("invalid", self.raw, name)

    def _batch(self, contents, *, corrupt_hash=False):
        batch = self.root / "batch.tar.gz"
        with tarfile.open(batch, "w:gz") as archive:
            def add(name, data):
                member = tarfile.TarInfo(name)
                member.size = len(data)
                archive.addfile(member, io.BytesIO(data))

            entries = []
            for index, (name, blob) in enumerate(contents.items(), start=1):
                slot = f"files/{index:06d}{Path(name).suffix.lower()}"
                entries.append(dict(archiveName=slot, fileName=name, size=len(blob),
                                    sha256="0" * 64 if corrupt_hash else hashlib.sha256(blob).hexdigest()))
                add(slot, blob)
            add("manifest.json", json.dumps(dict(version=1, fileCount=len(entries), files=entries)).encode())
        return batch

    def test_standard_txt_goes_directly_to_uploader_without_converter_installed(self):
        self.executable.unlink()
        contents = {
            "20260101-가상00가0000-S-01-0000000.TXT": b"############GNC-2000\r\nfirst",
            "20260102-가상00가0000-S-01-0000000.txt": b"############GNC-2000\r\nsecond",
        }
        batch = self._batch(contents)

        def validate(*, files, transmit, **kwargs):
            self.assertFalse(transmit)
            self.assertEqual({file.name: file.read_bytes() for file in files}, contents)
            return UploadResult(ValidationSummary(total=2, transferable=2), False)

        uploader = Mock()
        uploader.upload.side_effect = validate
        pipeline = JobPipeline(self.config, uploader=uploader, gnc_converter=self.converter)
        request = JobRequest("txt", batch.name, "id", "pw", DeviceType.GNC_2000)
        pipeline.submit(request)
        with patch.object(self.converter, "_run") as run, patch("etas_agent.pipeline.save_desktop_screenshot"):
            pipeline._process(request)
        run.assert_not_called()
        uploader.upload.assert_called_once()
        self.assertEqual(pipeline.get("txt").state, JobState.READY_TO_TRANSMIT)
        self.assertFalse(batch.exists())
        self.assertFalse((self.config.state_dir / "work" / "txt").exists())

    def test_rejects_mixed_or_invalid_exports_before_conversion(self):
        name = "20260101-가상00가0000-S-01-0000000.txt"
        data = b"############GNC-2000\r\nrecord"
        for contents in (
            {name: data, "MASTER.D20": b"raw"},
            {"MASTER.D20": b"raw", name: data},
            {name: data, name.replace("0101-", "0102-"): b"unrelated"},
            {"../" + name: data},
            {"notes.csv": data},
        ):
            with self.subTest(names=list(contents)), patch.object(self.converter, "_run") as run:
                with self.assertRaises(ValueError):
                    self.converter.convert("invalid", self._batch(contents), "")
                run.assert_not_called()
                self.assertFalse((self.config.state_dir / "work" / "invalid" / "gnc-input").exists())
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.converter.convert("invalid", self._batch({name: data}, corrupt_hash=True), "")

    def test_multi_file_job_hands_only_new_txt_to_uploader(self):
        contents = {"MASTER.D20": b"metadata", "CASPOM01.d20": b"trips"}
        batch = self._batch(contents)

        def simulate(exe, folder, vehicle):
            inputs = Path(folder.rstrip("\\"))
            self.assertEqual({p.name: p.read_bytes() for p in inputs.iterdir()}, contents)
            out = exe.parent / OUTPUT_DIR
            out.mkdir()
            (out / "converted.txt").write_bytes(b"trips")

        def validate(*, files, transmit, **kwargs):
            self.assertFalse(transmit)
            self.assertEqual([file.read_bytes() for file in files], [b"trips"])
            return UploadResult(ValidationSummary(total=1, transferable=1), False)

        uploader = Mock()
        uploader.upload.side_effect = validate
        pipeline = JobPipeline(self.config, uploader=uploader, gnc_converter=self.converter)
        request = JobRequest("batch", batch.name, "id", "pw", DeviceType.GNC_2000)
        pipeline.submit(request)
        with patch.object(self.converter, "_run", side_effect=simulate), patch(
            "etas_agent.pipeline.save_desktop_screenshot"
        ):
            pipeline._process(request)
        self.assertEqual(pipeline.get("batch").state, JobState.READY_TO_TRANSMIT)
        self.assertFalse(batch.exists())
        self.assertFalse((self.config.state_dir / "work" / "batch").exists())
        self.assertEqual(pipeline.store.mark_interrupted_jobs_stalled(), [])
        uploader.upload.assert_called_once()
